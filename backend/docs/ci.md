# Continuous integration

The Ticket 55 workflow `.github/workflows/ci.yml` defines five checks on pull requests, pushes to `dev`, `test` and `main`, and manual dispatch. Current candidates and actual verification are recorded in Ticket 55. Hosted execution remains pending push authorization. Policy tests parse YAML and enforce the contract; they do not prove GitHub accepted or executed it.

## Jobs and local commands

| Job | Commands | Boundary |
| --- | --- | --- |
| backend | `./mvnw -B -ntp verify`; `./mvnw -B -ntp -Pcompatibility verify`; `./mvnw -B -ntp -DskipTests package` | Every unit and PostgreSQL integration suite; the compatibility profile reruns them with the alternate dependencies. Windows uses `.\mvnw.cmd`. |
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

## Inputs and fixture isolation

External actions use full commit SHAs and release comments. Inputs pin Temurin `25.0.4+7.0.LTS` (the form setup-java lists; it rejects the four-part `25.0.4.1+1` and the short `25.0.4+7`), Node `24.21.0`, PostgreSQL `18.6` by multi-platform digest, PGDG client/libpq `18.6-1.pgdg24.04+2`, and Maven's `distributionSha256Sum`. Both psql installs use the signed official PGDG `noble-pgdg-archive` repository, which retains all released package versions after the live repository advances. The exact pins install with `--allow-downgrades`, so a runner image that already carries a newer `libpq5` cannot stop the job. npm must equal `packageManager` (`11.19.0`). Runner images and stable browser channels can change; their resolved versions are logged. Workflow YAML uses LF endings.

Every job's PostgreSQL service maps `55432:5432`, because the browser-test setup and `TestDatabase` accept a loopback cluster on `55432` or `55433` only; all `TEST_DB_PORT`, `DB_PORT` and `psql -p` values use `55432`. The `test-db` composite installs psql 18 and runs `CREATE EXTENSION IF NOT EXISTS pg_trgm SCHEMA public` as `postgres` (the search changeset and the test setup need it in `public`, which a plain role cannot create). Its `own-role` input (default `'true'`) decides who owns the database role. With `'true'` (`backend`, `migration-upgrade`) the action creates a random unprivileged role and same-name schema on `medi_wish_test` and exports `TEST_DB_*` for tests and `DB_*` for the jar; PostgreSQL's `$user` search path isolates runtime migrations. With `'false'` (`api-smoke`, `browser`) the harness creates and removes its own `mw_browser_*` role and schema, and the job-level `env` supplies its admin settings: `TEST_DB_HOST=127.0.0.1`, `TEST_DB_PORT=55432`, `TEST_DB_ADMIN=postgres`, `PGPASSWORD=ci-local-only` and `PSQL=/usr/lib/postgresql/18/bin/psql`. The input is applied through step `if:` conditions, never step `env`. The service container disappears with the job, including incomplete fixtures. `ci-local-only` is not a secret: it is a public credential exclusive to this disposable container. No production data or repository secrets enter CI. Fork PRs use `pull_request`, read-only contents permission and checkout without persisted credentials.

Every start of the application, including the non-web migration start, needs `APP_ENVIRONMENT` set to `production` or `testing`; the first start claims the schema for that identity. `migration-upgrade` therefore sets `APP_ENVIRONMENT=testing` for the base and head starts. Its start set is the database variables from `test-db`, `APP_ENVIRONMENT` and a generated `APP_AUTH_JWT_SECRET` (`openssl rand -base64 32`); a migration-only start needs no profile, server, storage or notification variable. The web start settings are not built in the workflow: the harness sets them for `api-smoke` and `browser`.

The JWT secret and the role password each receive their own `::add-mask::` before use or export; the policy and acceptance check validate this order per value. Masking hides job output, not artifact bytes. The harness generates its own JWT secret and role password in process memory and never prints them. Never upload `.env`, dumps or browser captures.

### Skipped-test guard

A frontend integration file without the harness's `MEDI_WISH_TEST_SCHEMA` skips its main cases silently, so after the harness line a `node -e` step reads `frontend/test-results/smoke.json` (relative, git-ignored, never uploaded) and fails `api-smoke` when the run had no tests or any test has status `skipped`, `pending` or `todo` in a file that is not `*.demo.integration.test.ts`. There is no literal skip count, so a new story's tests join automatically. The one accepted skip file is `environmentIsolation.demo.integration.test.ts` (opt-in two-jar demo, `MEDI_WISH_T54_DEMO`). The 28 browser `*Demo.spec.ts` demos (`MEDI_WISH_DEMO_DIR`) are also left out of CI and count as browser skips.

### Privacy basis for `api-smoke` output

`api-smoke` prints Vitest's verbose output to the job log. It contains only synthetic fixture data (the test names and the bounded error codes the tests assert); the harness keeps its generated JWT secret and role password in process environment and prints neither. No `api-smoke` log is uploaded or scanned: on failure the verbose output in the job log is the diagnostic. Accepted limitation: if the jar fails to start there, the harness reports only "see test-api.log", which is not uploaded; `migration-upgrade` starts the same jar and prints its output in the job log.

## Caches, diagnostics and recovery

Only Maven dependency downloads and npm's download cache are cached; keys include the POM/wrapper properties or lockfile. No `target`, `.next` or `node_modules` build outputs are cached. Every cached run still compiles, tests and migrates. The Maven naming convention discovers `*Test`/`*IT`; Vitest and Playwright discover new test files automatically.

The jar is a successful job handoff with a retention of one day; its absence fails upload. Failure-only Surefire/Failsafe reports and the protected Playwright output (`playwright-output*.log`, one file per browser run, since the wrapper truncates its log at each start) are retained seven days. Browser diagnostics identify failing source locations and project/status counts while withholding error bodies, locators, code frames, arbitrary stdout/stderr and attachments. Read failed test locations and safe startup diagnostics; artifact presence does not prove success. After failure/cancellation, rerun all jobs on the same revision with fresh services and fixtures. A cache hit never skips tests.

## Suite sizes and timeouts

The suites no longer fit 30 minutes: the backend job runs its suite twice (`verify`, then `-Pcompatibility verify`), and the browser job runs about 211 spec files on one worker in two invocations. The baseline counts (`baseline-counts:`), accepted skips and per-job `job-minutes:` are recorded in the Ticket 55 evidence by the measuring pass of the local acceptance run; the `timeout-minutes` values in `ci.yml` follow that measurement.

## Owner setup and deferred work

After authorized red/green runs, the owner configures protection on `dev`, `test` and `main`: require PRs, up-to-date branches and checks `backend`, `frontend`, `api-smoke`, `browser`, `migration-upgrade`. The agent never changes settings. Final local verification must use the exact checked-out PR merge SHA and immutable base.

Production releases/deployment, providers/hosting and the manual production migration gate remain deferred. actionlint is explicitly deferred; parser/policy success is not a hosted workflow result. Pushing requires separate named authorization. `browser` stays one job; sharding is recorded as deferred work.

## Acceptance checks

[`ci/Test-CiAcceptance.ps1`](../../ci/Test-CiAcceptance.ps1) runs the end-to-end acceptance checks for Ticket 55. It uses only tools the repository already needs: Windows PowerShell 5.1, Git, Java 25 with SnakeYAML from the local Maven repository (to read the workflow YAML), Maven through `mvnw.cmd`, Node.js with npm, `psql` 18, and the `bash.exe` that ships with Git for Windows (found next to `git.exe`; it runs the workflow's own npm assertion, the harness line and the skip guard). The script lives under `ci/` because `scripts/` is git-ignored and the checks must be versioned with the workflow they test.

Each check has a stable ID, `E2E-55-01` to `E2E-55-70`, and exactly one sub-ticket tag, `T0` to `T8`. The tag names the sub-ticket whose "Done when" list first requires the check. A gate runs the checks of one sub-ticket and of every sub-ticket it depends on:

| Gate | Tags included |
| --- | --- |
| `T0` | T0 |
| `T1` | T0, T1 |
| `T2` | T0, T1, T2 |
| `T3` | T0, T1, T3 |
| `T4` | T0, T1, T2, T4 |
| `T5` | T0 to T5 |
| `T6` | T0 to T6 |
| `T7` | T0 to T5, T7 |
| `T8` | all |

Run from the repository root:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File ci/Test-CiAcceptance.ps1 -List                        # every check, its tag and the IDs in each gate
powershell -NoProfile -ExecutionPolicy Bypass -File ci/Test-CiAcceptance.ps1 -Gate T2 -Level Full         # a whole gate
powershell -NoProfile -ExecutionPolicy Bypass -File ci/Test-CiAcceptance.ps1 -Id 27,28 -Level Build       # chosen checks only
powershell -NoProfile -ExecutionPolicy Bypass -File ci/Test-CiAcceptance.ps1 -Gate T8 -Level Full -Candidate HEAD
```

### Levels

| Level | What runs | Cost |
| --- | --- | --- |
| `Static` (default) | Reads the candidate's files and Git metadata, and the ticket evidence. | Seconds plus one local clone; no build, network, database or ports. |
| `Build` | Also, in the candidate, the policy test, the probe CLI against a fake health server, `npm ci` and the health unit tests, and a Maven wrapper download with a good and a tampered `distributionSha256Sum`. | Minutes; random free ports; downloads Maven once into the run folder. |
| `Full` | Also selected job commands of the workflow run locally in the candidate, the policy mutations and the controlled failures. | Long. Needs the local PostgreSQL 18 test cluster (`-DbHost`, `-DbPort`, default `127.0.0.1:55432`, database `medi_wish_test`), `psql` 18 (`-PgBin`) and the runtime tools. The api-smoke and browser jobs need the harness ports (`18115`, `3115`-`3119`, all moved by `-PortShift`) free immediately before they start. |

A check above the chosen level reports `NOTRUN`. A gate is complete only when every one of its checks has run at `Full`.

### How the Full level mirrors CI

The Full level is a local stand-in, not a run of the workflow: only GitHub Actions runs prove that `ci.yml` executes. Reading `ci.yml` with SnakeYAML proves that it is YAML and meets the policy rules, not that GitHub accepts it; actionlint is an open item, deferred, and is not used. The script runs each job's own `mvnw`, `npm` and probe commands in the job's `working-directory`, translating `./mvnw` to `.\mvnw.cmd`. Every wrapper call names `.\mvnw.cmd` with its folder, because `cmd.exe` does not run a program from the current folder when `NoDefaultCurrentDirectoryInExePath` is set, as it is in agent shells. `npx playwright install` is CI-only and is skipped; Chrome and Edge must already be installed. It fails a check when a command is hidden behind `cd`, `&&`, a pipe or shell expansion that the local run cannot mirror, so CI and local runs stay the same commands. What the workflow does in other steps (the run-owned role and schema, the generated JWT key of the migration start, the base and head migration runs) the script reconstructs itself. `api-smoke` runs the workflow's own harness line, so the test-API harness starts the jar and generates its keys and `mw_browser_*` role, exactly as `frontend/docs/tests/browser/testApi.ts.md` documents.

- **Candidate.** Every level reads one candidate, cloned once into the work directory before any check runs. `-Candidate WorkingTree` (the default) snapshots the tracked files, including uncommitted changes, through a temporary stash commit under `refs/ci-acceptance/`, which is deleted afterwards. It refuses to start (exit 3) while untracked, non-ignored files exist, because the snapshot would leave them out: `git add` or remove them first. It also stops with exit 3 when `git stash create` or the temporary ref fails, or returns no snapshot while tracked files are modified, so a failed snapshot never tests `HEAD` in its place. `-Candidate HEAD` clones the last commit; the final T8 run uses it. Only checks 01, 02 and 67 (branch, remote refs, clean tree) read the checkout itself. The candidate SHA is printed and recorded in `summary.json`.
- **Database.** Each run creates its own login roles, `mw_e2e_<hex>`, on the `medi_wish_test` database and drops them afterwards, the idle `mw_e2e_hold_<hex>` session role included (also when a check errors). `E2E-55-52` counts only `mw_e2e_` roles and schemas that appeared after the run's start snapshot, so roles that earlier or concurrent runs left on the shared cluster are not this run's leftovers. It never connects to any other database, and never to `medi_wish_dev`. The browser suite creates its own `mw_browser_<hex>` role in `testApi.ts` and drops it in its teardown, which a timeout's forced kill skips. `testApi.ts` does not report the role it created, and the script does not hold the harness ports (`18115`, `3115`-`3119`, plus `-PortShift`) while the job runs, so a role that appears between the snapshots taken before and after the browser job may belong to another suite on the same cluster. The script therefore never drops `mw_browser_` roles: it prints the new ones with the SQL to drop them once no other suite runs, and `E2E-55-42` fails on them.
- **Ports.** Shared Full preflight checks the test cluster and runtime versions. `api-smoke` and `browser` both run through the test-API harness, whose ports are fixed by `testApi.ts`: the API on `18115` and the browser servers on `3115`-`3119`. `-PortShift N` (0-1000) moves all of them by `N` through `MEDI_WISH_TEST_PORT_SHIFT`, for a machine where those ports are busy. Immediately before the api-smoke run and before the browser setup, the script checks the API port (and, for browser, all six). An occupied port remains `ERROR` for that job and checks that depend on it; unrelated Full work can proceed. The harness refuses to use the occupied port and leaves the other server running.
- **Environment.** Before its first subprocess (the YAML reader's Java, Node, npm, Maven), the script clears inherited variables that could redirect a build or add options (`SPRING_*`, `DB_*`, `APP_*`, `TEST_DB_*`, `MEDI_WISH_*`, `JAVA_TOOL_OPTIONS`, `JDK_JAVA_OPTIONS`, `_JAVA_OPTIONS`, `MAVEN_OPTS`, `MAVEN_ARGS`, `MVNW_*`, `NODE_OPTIONS`, `npm_config_*`) at every level, and restores them at exit. A machine that needs an npm proxy setting must put it in a user `.npmrc`, not the environment.
- **Paths.** A job's `working-directory`, a `tee` target must resolve inside the clone; `..`, absolute or `~` paths that leave it fail the check instead of running or writing outside. Every result detail (including the tail of a failed command) and `summary.json` show a value the run generated (a role password or a JWT key) as `[withheld]`. At exit, after the clones are removed, every retained text file under the work directory (top-level and nested logs, copied reports, and with `-KeepWorkDir` the clone's tee targets) that still contains such a value is replaced by a notice; the walk skips links, `node_modules` and `.git`. Values the browser suite generates inside `testApi.ts` are not known to the script. A `-WorkDir` containing `%` is refused (exit 3), because `cmd.exe` would expand it; the clones are removed with `rmdir /s /q`, which removes a junction inside them without entering it.
- **Base.** `-BaseRef` (default `dev`) is resolved once, at the start, to a commit SHA. The migration checks build that SHA, and the summary records it, so a moving `dev` cannot change the base mid-run.
- **Maven.** Every build runs in the clone, so it never touches the working tree's `target/`. The script never runs `mvnw clean`. `-MavenOffline` adds `-o` to the job commands for machines without network access.
- **Workflow rules beyond the policy test.** `E2E-55-16` accepts only `if: github.event_name == 'pull_request'` on `migration-upgrade` (an inverted or broader condition fails). `E2E-55-18` accepts exact Java 25 releases including the fourth numeric field in `25.0.4.1+1`, and also requires every job to log the runner image (`$ImageOS`, `$ImageVersion`) and the resolved Java and Node versions, and the Chrome and Edge versions in `browser`. Every job with `setup-node` needs a one-line bash test (`test`, `[` or `[[`) of `$(npm --version)` against `packageManager`; the script runs each such line in Git Bash in its working directory with a fake `npm` first on `PATH`, and it must pass when `npm` prints `packageManager`'s version and fail when it prints another one. `E2E-55-24` requires the run-owned database setup of the `test-db` action (a schema owned by the role; `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USERNAME` and `DB_PASSWORD` exported next to `TEST_DB_*`; `pg_trgm`; the `own-role` input and its step conditions) and the frozen migration start set: `APP_ENVIRONMENT=testing` and a `APP_AUTH_JWT_SECRET` generated with `openssl rand -base64 32`, with no removed MFA key. `E2E-55-25` also requires the three starts in step order (the base jar, then the candidate jar twice) after the base worktree and base build, and rejects any step or job `if` other than the documented ones (the policy's `CONDITIONS` rule); a local job whose step carries another condition fails instead of running. `api-smoke` and `browser` set no auth key, because the harness supplies theirs. `E2E-55-25` requires each job to run the documented local commands (the one harness line in `api-smoke`, both wrapper invocations in `browser`, no step `env` outside the allow-list) and the base build of `migration-upgrade` to call `sh ./mvnw`, because the pull request base can store `mvnw` without the executable bit (`dev@e2cb50d4` does). `E2E-55-39` requires each generated value (the role password in `test-db`, the JWT secret in `migration-upgrade`) to be masked with its own `::add-mask::` before any use or export. No `api-smoke` log is uploaded or scanned (see the privacy basis above), so the check has no log-scan step.
- **Mutations.** The mutation checks (`E2E-55-32`, `40` and `59`) edit a copy of the real files one rule at a time. Each edit must make `CiWorkflowPolicyTest` fail on the broken rule's own assertion: a failed test case whose name or message matches that mutation's pattern (for example `pin|sha` for an unpinned action). A failure of another rule is `FAIL`; a compile error, a missing report or a test error is `ERROR`, never a rejection. The restored files must pass again.
- **Suite counts.** `E2E-55-51` counts the tests that ran, excluding skipped ones, and compares them with the delivered-story baseline: exactly one evidence line `baseline-counts: backend-unit=N backend-it=N frontend-unit=N frontend-integration=N browser=N`, recorded in T0 (`E2E-55-08` requires it) and raised in place as stories land; a second `baseline-counts` line is ambiguous and fails `08` and `51`. A skipped backend test needs an evidence line `accepted-skip: <class>#<method> <decision>`; frontend unit skips stay 0 and `api-smoke` skips are the skip guard's verdict. Browser skips are compared exactly with one evidence line `accepted-skip-count: <invocation> <project>=N` per invocation (`default`, `sweep`) and project (`chrome`, `msedge`). Browser counts come only from exactly one anchored five-count reporter summary (`passed, failed, skipped, flaky, not run`); source-line numbers cannot count as tests. Missing or duplicate summaries fail. Browser tests that did not run are recorded separately and fail this gate. Check 51 first runs the pure summary command regression against literal counts, including a source line 8 before a summary of 22.
- **Controlled failures.** Checks `E2E-55-44` to `50` break one thing in the clone (a unit test, an applied changeset, the lockfile, an action pin, lint, types, a frontend test). Each must fail the matching job command, and restoring it must pass. Nothing is pushed. `E2E-55-61` then inspects the failure diagnostics: every failure-upload path must hold files after the local run, and the backend reports and the Playwright output are each required on their own, besides the red run's reports (`api-smoke` uploads nothing, so no smoke log is required). It also runs the browser diagnostic privacy regression, which injects runtime-generated values into a controlled failing Playwright run and checks both console output and the artifact; the harness-generated value scan alone cannot cover browser-issued credentials. The harness snapshots the real journey artifact bytes before the controlled fixtures and requires identical bytes afterward, independently of the reported count. Its artifact must also have exactly one complete summary agreeing with the real journey summary.

### Statuses and exit codes

| Status | Meaning |
| --- | --- |
| `PASS` | The check ran and its criterion holds. |
| `FAIL` | The check ran and the criterion does not hold; the detail says why. |
| `ERROR` | The environment or the harness failed (for example, no `psql` 18, a busy port, no network); this is not a product result. |
| `BLOCKED` | The check needs a GitHub Actions run, and pushing is not authorized. |
| `NOTRUN` | The check needs a higher `-Level`. |

The script exits with `1` if any check failed, `3` if any errored or on a usage error (an unknown `-Id`, an empty selection, untracked files, an existing `-WorkDir`), `2` if any is blocked or not run, and `0` only when every selected check passed. Each run writes `summary.json` and the command logs to `%TEMP%\mw-ci-acceptance\<run id>\` (the run ID is a timestamp plus a random suffix), or to `-WorkDir`, which must not exist yet. The script creates that folder itself with a marker file holding the run ID, and deletes only directories inside a folder it created; it refuses any other target. The clones are removed after the run unless `-KeepWorkDir` is given; the logs and the summary stay for review.

### Checks that need GitHub

Checks `E2E-55-53` to `57`, `62`, `63`, `65`, `66`, `69` and `70` can be proved only by a GitHub Actions run. Pushing to `origin` is not authorized, so they report `BLOCKED: push not authorized` and never pass on their own. Once the user authorizes the push and the run exists, record one line per check in a Markdown file under the ticket's `evidence/` folder:

```text
E2E-55-53: https://github.com/n-saakib/medi-wish-bd/actions/runs/<run id> <what the run showed>
```

Then rerun with `-PushAuthorized`. The script then requires exactly one line per check ID, so every field comes from one record (a second line for the same ID, from an older run or a re-run, fails until the record is edited in place), distinct run URLs of this repository's `origin` (two for `54` and `55`, the red run and the green run; none for `57` and `70`, which record a decision), and the fields named in the check: for example `checked out <sha>`, `runner image <version>` and `npm 11.19.0` with every job name for `53`; `CiProofTest`, red and green for `54`; `chrome <version>` and `msedge <version>` for `56`. `66` requires `linux` and `windows` per-suite counts, separated by `;`, that are equal (and equal to this run's counts when `51` ran in it):

```text
E2E-55-66: <run URL> linux backend-unit=N backend-it=N frontend-unit=N frontend-integration=N browser=N; windows backend-unit=N backend-it=N frontend-unit=N frontend-integration=N browser=N
```

`69` requires `checked out <sha>` equal to the tested candidate (the SHA the run actually checked out, which for a `pull_request` run is GitHub's merge commit), `base <sha>` equal to the resolved `-BaseRef`, and the CI per-suite counts, which must equal the counts `51` measured in the same run (otherwise `69` is `NOTRUN`). Counts are tests that ran, skipped ones excluded. `70` requires branch protection `enforced` on `dev`, `test` and `main`, all five required checks by name (`backend`, `frontend`, `api-smoke`, `browser`, `migration-upgrade`) and "up to date"; "not yet enforced" fails. These checks are manual attestations: the script reads the evidence, not the runs, so a `PASS` needs a person to review the linked runs, and the summary says so. `E2E-55-02` fails if a branch for this ticket, or a `ci-proof-*` branch, exists on `origin` without `-PushAuthorized`.

The ticket evidence lives in the git-ignored planning folder. By default the script uses the folder in the checkout it runs from when that checkout has one, and otherwise the main checkout's folder (found through the Git common directory); pass `-TicketDir` to point elsewhere.

Mutation fixtures preserve executable inputs: the dependency-range mutation targets JobRunr in the inactive compatibility profile, so offline Maven reaches the policy assertion; the injection payload remains part of the parsed run command instead of a YAML comment. Resolver/compile errors remain errors. The integration script selects verbose reporting so both smoke and session suite names are present in its captured evidence.

### Browser summary commands

[`ci/Read-BrowserSummary.ps1`](../../ci/Read-BrowserSummary.ps1) is the PowerShell command used by the acceptance harness to read protected browser diagnostics. `-Text` accepts the console or artifact text and returns `Passed`, `Failed`, `Skipped`, `Flaky` and `NotRun` totals plus `ChromePassed`, `MsedgePassed`, `ChromeSkipped` and `MsedgeSkipped` per-project record counts from exactly one complete summary line. Embedded source-location lines, missing summaries, duplicate summaries and incomplete formats are rejected rather than silently yielding zero or a line number.

[`ci/Test-BrowserSummary.ps1`](../../ci/Test-BrowserSummary.ps1) exercises that command without PostgreSQL, application servers or browsers. Run `powershell -NoProfile -ExecutionPolicy Bypass -File ci/Test-BrowserSummary.ps1` from the repository root. Its independent literal fixture places a passed test at line 8 before a summary of 22, then covers each count and invalid/missing/duplicate summaries. The full acceptance count gate runs it automatically.
The browser gate requires actual anchored Chrome and Edge passed-test records, rather than the former list reporter's bracketed project names. It rejects positive failed, flaky or not-run totals; skipped tests are accepted only when each invocation and project matches its `accepted-skip-count` evidence line exactly (check `E2E-55-51`). The public parser regression also rejects selection-only/legacy/failing lines as evidence of project execution and runs 23 checks.
