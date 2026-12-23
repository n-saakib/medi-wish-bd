# Ticket 26 E2E development contract

Deliver committed Order notifications through durable processing, branch `ticket-26-order-notifications` cut from `dev` at `ed1deb7`. **Status: frontend harness, helper and tests written test-first on 2026-12-07; with the uncommitted Ticket 26 backend they pass (unit, N-26-01, `@t26`, `@t25` regression; see Verification). The Chrome-and-Edge story-close run is still open.** Cases, environment and commands follow the ticket's `26-e2e-test-plan.md` ("the test plan"). The route, projection and capture format follow `26-implementation-plan.md` §3 ("the plan"). This page records only the frontend share.

## Accepted behavior

Placing an Order commits one `ORDER_PLACED` outbox intent in the same transaction (Ticket 25). A background worker fans each intent out into one delivery per channel: SMS to the Order's delivery mobile, and email for an account Order whose account has an email. It then sends each delivery through the configured provider, with a stable dedupe key, persisted outcome classes and bounded retries. The message is English, holds the Tracking Number and total, and never holds the guest password. Admins and Moderators can read an Order's notification status; Customers cannot. No real SMS or email leaves a test run: the `capture` provider writes one JSON file per send.

## Contract under test

| Item | Value |
| --- | --- |
| Route | `POST /api/staff/orders/notification-status`, body `{"trackingNumber":"MW-XXXX-XXXX"}`, Bearer, Admin or Moderator |
| `200` body | `{"events":[{"type","state","createdAt","deliveries":[{"channel","state","attempts","outcome","nextAttemptAt","updatedAt"}]}]}` exactly; no Tracking Number, recipient or dedupe key; deliveries SMS then email; instants in UTC with `Z` |
| States | event `QUEUED` (no deliveries yet) or `PROCESSED`; delivery `PENDING`, `SENDING`, `SENT`, `FAILED`, `UNKNOWN`; `nextAttemptAt` only while `PENDING`; `outcome` `null` when `SENT` |
| Outcome codes | `REJECTED`, `NO_RECIPIENT`, `LOCAL_FAILURE`, `PROVIDER_UNAVAILABLE`, `PROVIDER_UNKNOWN`, `INTERRUPTED` |
| Errors | bounded `{code,message,requestId}` with `no-store` and `X-Request-ID`; a Customer gets `403 ACCESS_DENIED`; `401`, `400`, `404` and `415` are owned by backend IT-26-06 |
| Capture file (§3.4) | `<CHANNEL>-<dedupeKey>-<uuid>.json` in the capture directory, written as `.json.tmp` and renamed; keys exactly `channel`, `dedupeKey` (20-symbol Crockford Base32), `recipient`, `text`, plus `subject` for email |
| Tables | `outbox_events` (`order_id`), `notification_deliveries` (`outbox_event_id`) |

## Environment

As for [Ticket 25](ticket-25-e2e.md#environment): native Windows, PostgreSQL 18 UTF-8 cluster 55433, the jar started by [`testApi.ts`](tests/browser/testApi.ts.md) on API 18115 and site 3115, and `MEDI_WISH_TEST_PORT_SHIFT` when either port is busy.

- **Notification settings.** `apiEnvironment` drops every inherited `APP_*` variable, so `testApi.ts` sets `APP_NOTIFICATIONS_PROVIDER=capture`, `APP_NOTIFICATIONS_POLL_INTERVAL=PT0.5S` and `APP_NOTIFICATIONS_CAPTURE_DIRECTORY` itself. The directory is run-owned and absolute: `backend/target/test-notification-capture/test-browser-<12 hex>`. It is created before the spawn, published to workers as `MEDI_WISH_TEST_NOTIFICATION_CAPTURE_DIR`, and removed at teardown. The worker uses the backend's default (on). These edits and their `tests/testApi.test.ts` expectations must land **in the same commit as the backend setting**: a jar that refuses unknown or missing notification settings would fail global setup for every ticket.
- **`tableFingerprints`** always leaves out `notification_deliveries`, because the worker updates it after any earlier Order of the serial run. No other spec needs an edit.
- Access tokens last 10 s, so every poll signs in again inside the loop.
- An API started by hand for `npm run test:integration` needs the same three `APP_NOTIFICATIONS_*` settings, or N-26-01's deliveries never reach `SENT`.

## Fixtures and helpers

[`tests/browser/notificationStatus.ts`](tests/browser/notificationStatus.ts.md) is leaf-only: it imports only `testApi.ts` and Node modules. It provides the contract constants, `notificationStatusBody`, `notificationStatus`, `awaitDeliveryState`, `capturedMessages`, `captureDirectoryFiles`, `parseCapturedMessage` and `notificationRowCounts`. Its unit test is [`tests/notificationHelpers.test.ts`](tests/notificationHelpers.test.ts.md). The spec reuses `seedCartProduct` and `cartApi` (`cartSupport.ts`), `expectPlacementResponse`, `secretForms`, `tablesContaining` and `syntheticRecipient` (`checkoutSupport.ts`), `registerThroughApi`, `grantRole` and `apiLogPath`. All data is synthetic and per test.

## Tags

Playwright: `@t26`, `@t26-T5`, `@security`, `@cross-25-26`. Vitest has no tags; each test name starts with its case id, so `-t N-26-01` selects both N-26-01 tests.

## Cases

| Case | File | Checks |
| --- | --- | --- |
| N-26-01 | [`tests/orderNotifications.integration.test.ts`](tests/orderNotifications.integration.test.ts.md) (Vitest `integration`) | Two tests. The account journey (`it.skipIf` without `MEDI_WISH_TEST_SCHEMA`, 60 s): an Order with an email reaches SMS and email `SENT`, `attempts` 1, exact key sets, and its owning Customer gets `403 ACCESS_DENIED`. The denied path always runs, against any API: a fresh Customer reading an unknown Tracking Number gets the same bounded `403`. |
| E2E-26-01 | [`tests/browser/orderNotificationsApi.spec.ts`](tests/browser/orderNotificationsApi.spec.ts.md) (`chrome` only) | Guest Order; the Moderator, on its own request context, sees the SMS `SENT`. Exactly one capture file holds the Tracking Number, the recipient mobile and the total. No capture file of any kind (`.json.tmp` included), raw or normalized to upper-case letters and digits, and no table or API log line holds a password form; the log also holds no mobile or Tracking Number. A replay keeps one outbox row and one delivery. |
| Harness | [`tests/testApi.test.ts`](tests/testApi.test.ts.md) | The three spawn settings; the capture directory is created before the spawn (a failure creating it cleans up without a spawn), published only to workers, and removed even when storage removal fails; `notification_deliveries` is always left out of `tableFingerprints`. |

## Owned elsewhere

Durability, crash and restart, resend with the same key, outcome classes and backoff, overlap and fencing, all denied paths and input abuse, migration, statement counts and startup refusal are owned by backend IT-26-01 to IT-26-08 and CFG-26-01 (test plan §7). Template text, dedupe key generation, the projection allowlist and the capture adapter are owned by backend unit tests (test plan §8). The manual in-app check is UAT-26-01.

## Commands

From `frontend/`, after the backend jar is built (test plan §11):

```powershell
# $env:MEDI_WISH_TEST_PORT_SHIFT='100'
$env:TEST_DB_HOST='127.0.0.1'; $env:TEST_DB_PORT='55433'; $env:PSQL='C:\Program Files\PostgreSQL\18\bin\psql.exe'
npx vitest run --project unit tests/notificationStatus.test.ts tests/testApi.test.ts
npx playwright test --project=chrome --grep "@t26"
npx playwright test --project=chrome checkout privacy
node --input-type=module -e "import { execSync } from 'node:child_process'; const { default: startTestApi, apiUrl } = await import('./tests/browser/testApi.ts'); const stop = await startTestApi(); try { execSync('npx vitest run --project integration tests/orderNotifications.integration.test.ts -t N-26-01 && npx vitest run --project integration tests/checkout.integration.test.ts && npm run probe', { stdio: 'inherit', env: { ...process.env, MEDI_WISH_API_URL: apiUrl } }); } finally { await stop(); }"
npx tsc --noEmit; npm run lint
```

Before the story closes, on Chrome and Edge: `npx playwright test checkout orderNotifications cart accountCart addresses staffRoles accountRecovery privacy journey matrix`.

## Verification

Static and unit checks, 2026-12-07, base `ed1deb7` plus the uncommitted frontend test changes, in `frontend/`:

- `npx vitest run --project unit tests/notificationStatus.test.ts tests/testApi.test.ts`: 2 files, 132 passed (after the review fixes).
- `npx tsc --noEmit`: exit 0.
- `npm run lint`: exit 0.
- `npx playwright test --list --grep "@t26"`: 2 tests in 1 file (`chrome` and `msedge`; the `msedge` one skips itself at run time).

`node_modules` was installed from the local npm cache (`npm ci --offline`).

Green run, 2026-12-07 to 2026-12-08, base `ed1deb7` plus the uncommitted Ticket 26 backend and frontend changes, jar rebuilt from this worktree with `.\mvnw.cmd -o package "-DskipTests"` (exit 0). Run from `frontend/` with `TEST_DB_HOST=127.0.0.1`, `TEST_DB_PORT=55433`, `PSQL` set and `MEDI_WISH_TEST_PORT_SHIFT=300` (API 18415, site 3415), because another session held 18115 and 3115. No code fixes were needed.

- `npx vitest run --project unit tests/notificationStatus.test.ts tests/testApi.test.ts`: 2 files, 132 passed.
- `npm test`: 82 files, 2047 passed. A first run without `TEST_DB_HOST`/`TEST_DB_PORT` failed 6 `addressSupport.test.ts` tests on the harness's database-target guard: an environment block, not a failure.
- `npx tsc --noEmit` and `npm run lint`: exit 0.
- The `startTestApi` command above: N-26-01 2 passed, 0 skipped (the account journey ran against the harness API with `MEDI_WISH_TEST_SCHEMA` set); `tests/checkout.integration.test.ts` 2 passed; `npm run probe` liveness and readiness `up`.
- `npx playwright test --project=chrome --grep "@t26"`: 1 passed (E2E-26-01).
- `npx playwright test --project=chrome --grep "@t25"`: 15 passed (Ticket 25 regression).

Environment blocks: the shared cluster 55433 was found stopped once between runs and was restarted detached; a first `@t26` attempt ended when its parent process exited, before the API started, and was rerun. The Chrome-and-Edge story-close run listed under Commands has not been run yet.

Post-merge sanity run, 2026-12-08, `dev` at `91f4653` (run in this worktree at `239f428`, whose tree is identical), jar rebuilt with `.\mvnw.cmd -o -q -DskipTests package`, `MEDI_WISH_TEST_PORT_SHIFT=300` (another session held 18115 and 3115):

- The `startTestApi` command with `tests/orderNotifications.integration.test.ts -t N-26-01` and `npm run probe`: 1 file, 2 passed, 0 skipped; liveness and readiness `up`.

Partial cumulative results from the same day and revision, gathered before the scope changed to the sanity set only:

| Check | Result |
| --- | --- |
| Backend `.\mvnw.cmd -o verify` | BUILD SUCCESS in 24:26: 1,538 unit tests and 662 ITs, 0 failures, 1 skipped (the usual `DependencyCompatibilityIT`) |
| Backend `.\mvnw.cmd -o -Pcompatibility verify` | BUILD SUCCESS in 25:38: 1,538 unit tests and 662 ITs, 0 failures, 0 skipped |
| `npm run verify` | lint and types passed; units 2,131 of 2,132 twice. The first failure, `storefrontSupport.test.ts` (expected site port 3115, got 3415), came from running units with the port shift set: an environment block. The second, `HeaderSearch.test.tsx:215` (search sent before the 250 ms debounce), passed on its rerun: a flake under load. Each file passed alone (23 and 16 tests); `npm run build` then passed. |
| `npx vitest run --project integration` and `npm run probe` under `startTestApi` | 18 files, 32 passed; probe `up` |
| `npx playwright test` (full, 1,826 tests, Chrome and Edge) | Not completed: the runner exited (code 4) at test 931. 43 tests failed, every one with a crashed browser or worker (`Target crashed`, or exit code `0xC000026B`), not an assertion; no failure before test 449. The shared cluster 55433 was also found stopped afterwards and recovered from an unclean shutdown, so the machine lost processes in the same window. Not rerun. |

No uninterrupted full browser run exists for this revision.

Record later runs here, with revision, date, commands and counts, and keep environment blocks separate from failures.

## Open items

- The SMS text is assumed to hold the total exactly as `summary.total` (for example `58.25`). If the template formats money differently (`৳`, separators), step 3 of E2E-26-01 must follow the backend's documented template.
- The SMS `recipient` is assumed to be the delivery mobile as entered (`01…`, 11 digits). If the adapter normalizes it to `880…`, the comparison changes; the log scan already refuses both forms.
