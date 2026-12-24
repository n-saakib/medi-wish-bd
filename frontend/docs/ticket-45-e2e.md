# Ticket 45 E2E test plan

Staff regenerates one guest Order's password after manual verification, branch `ticket-45-guest-password-regeneration` cut from `dev` at `844a2e1` (Tickets 25, 26, 30, 33, 34 and 44 merged). **Status: plan written 2026-12-08; specs not yet written, nothing run.** The browser cases now live in [`guestOrders.spec.ts`](tests/browser/guestOrders.spec.ts.md) (Ticket 71).

Sources: story `45-guest-support-reset.md` (AC1–AC7, U1, I1, R1, the required-test table, the credential-display regression paragraph, cumulative checkpoint), sub-tickets 45.T1–T8, `TESTING.md`, `WORKFLOW.md`, `DECISIONS.md` Q36 and Q37, ADR-0030, design `staff-guest-orders.html`.

## Contract source

The implementation plan `45-implementation-plan.md` (ticket-drafts folder; decisions D1–D14, integration cases C1–C11) is the contract; on any conflict the implementation plan wins (plan header) and this page is updated.

| Item | Contract (plan section) |
| --- | --- |
| Page | The **Guest password** section on `/staff/orders/{id}` of a guest Order: **Regenerate password** → dialog → once-only panel with **Copy** and **Done** (D9, D10, D12; §7 deviations: no list column, one form then the result, no cause named in the stale warning, "Retry after success" is the generic replay message) |
| API | `POST /api/staff/orders/{orderId}/guest-password`, `hasRole("MODERATOR")`, Bearer, no CSRF (D1) |
| Body | Exactly `commandId`, `credentialVersion`, `methods` (1–4 of `PRODUCTS`, `ADDRESS`, `CALLBACK`, `OTHER`), `outcome` (`VERIFIED` or `NOT_VERIFIED`), `note` (1–500) (D2) |
| Answer | `{commandId, outcome, recordedAt, credentialVersion, password, replayed}`; `password` only in the fresh `VERIFIED` answer, else `null`; `no-store` (D8) |
| Order of checks | Lock → account or unknown Order `404` → recorded command replays (`replayed: true`, no password, nothing written) or `409 ID_CONFLICT` → stale version `409 STALE_UPDATE` → write (D3, D4) |
| Revocation | Old password fails (verifier replaced); Ticket 30 `MW_GUEST_ORDER` cookies fail on their next read (version mismatch) (D6) |
| Detail | `guestAccess` is `null` for an account Order, else exactly `{credentialVersion}`; audit rows, notes and methods are never echoed (D9) |
| Client | Command id from `crypto.randomUUID()` when the dialog opens, kept on an uncertain failure; `409` closes, reloads and warns; replay shows the "can't be shown again" message; validation inline with no request (D11, D13) |
| Secret | Only in React state of the open dialog; never URL, storage, title, console (D12) |
| Out of scope | OTP "Forgot password?" (Ticket 31, on hold), SMS or email delivery, staff MFA (Ticket 63), list-row, bulk or per-mobile reset (D10, R1), account-password reset (Ticket 07) |

## Environment and ports

As for [Ticket 34](ticket-34-e2e.md#environment-and-ports): cluster 55433, test API 18115 and site 3115 started by `testApi.ts`, `$env:MEDI_WISH_TEST_PORT_SHIFT` for the run only when a port is busy, never stop another worktree's process, never run `npm run verify` alongside Playwright. Rebuild the fat jar with `mvnw -o -q -DskipTests package` after any IT run with `-Dspring-boot.repackage.skip=true`.

## Test data and isolation

- All data is synthetic. Guest Orders come from `placeGuestOrderThroughApi` (returns the real guest password and Tracking Number), account Orders from `placeAccountOrderThroughApi` (`checkoutSupport.ts`), each on a **fresh unique mobile** (`syntheticMobile()`). Staff get their role through `grantRole` and sign in with `signInFor`.
- **One Order per case.** Regeneration changes the target's verifier and version, so no case reuses another case's Order. Siblings that must stay untouched are placed under the same mobile as the target.
- Passwords, Tracking Numbers and mobiles are never printed. Failures compare booleans (`expect(text.includes(password), 'the page shows the password').toBe(false)`); the "shown" password is read only from the secret panel and compared, never attached or logged.

## Fixtures and helpers

[`guestPasswordSupport.ts`](tests/browser/guestPasswordSupport.ts.md) holds the Ticket 45 helpers (contract checks, API calls, audit read and the page object), with unit checks in `tests/guestHelpers.test.ts`. The spec also reuses `guestTrackingSupport.ts`, `guestOrdersSupport.ts`, `staffOrdersSupport.ts`, `checkoutSupport.ts` and `testApi.ts`.

Failure messages and `expect` labels never interpolate a password, note, mobile or Tracking Number.

## Tags

`@t45` on every case. Cross-story cases carry `@cross-NN-45` explicitly; other tags are in the table below.

## Browser cases

All cases are in [`guestOrders.spec.ts`](tests/browser/guestOrders.spec.ts.md). Ticket 71 merged the cases of this plan into four.

| Case | Browser | Tags (all also `@t45`) | Proves |
| --- | --- | --- | --- |
| E2E-45-01 | both | `@smoke`, `@security`, `@recovery`, `@cross-25-45`, `@cross-30-45`, `@cross-34-45` | a Moderator regenerates once; the old password and open access stop working |
| E2E-45-10 | both | `@regression`, `@security` | the new password is shown once and is in no URL, storage, console, later answer, table or log |
| E2E-45-11 (also `@t44`) | Chrome | `@security`, `@cross-08-44`, `@cross-08-45` | a demoted Moderator is signed out; other roles are turned away |
| E2E-45-21 | both | `@a11y`, `@compat` | keyboard use of the dialog and secret panel at phone and wide width |

The other case ids of this plan are proved by `GuestPasswordRegenerationIT`, `RouteAccessIT`, `GuestPasswordSection.test.tsx` and `StaffOrderDetail.test.tsx`.

## Node integration test

N-45-01 the staffGuestPassword Node test (now `tests/guestOrders.integration.test.ts`) (vitest `integration` project, under `startTestApi`) checks `regenerateGuestPassword` and the `guestAccess` projection of `src/lib/staffOrders.ts` against the real API: a verified success projects the password, a replay projects `null`, and a stale or invalid command maps to the bounded error keys.

## Owned by unit and backend IT

The strict body parsing matrix, replay-before-stale ordering, `toString` secrecy, CHECK constraints and the migration from `044` (a Liquibase and catalog check), the parallel races at row-lock level (the same-version and same-command races, no E2E duplicate) and the log-line checks of plan C4, C8 and C9 are in `GuestPasswordRequestsTest`, `GuestPasswordServiceTest`, `GuestPasswordSecurityTest` and `GuestPasswordRegenerationIT`/`GuestPasswordRegressionIT` (plan §6), plus the client unit tests (`staffOrders.test.ts`, `GuestPasswordSection.test.tsx`).

## Cross-story cumulative cases

| Tag | Stories | Shared contract | Case |
| --- | --- | --- | --- |
| `@cross-30-45` | 30 guest tracking | New password opens `/track`, old fails, old cookie revoked, version boundary | E2E-45-01 |
| `@cross-34-45` | 34 staff Orders | Detail page, status and `version` unchanged by regeneration | E2E-45-01 |
| `@cross-08-45` | 08 staff roles | Demotion revokes the command | E2E-45-11 |
| `@cross-25-45` | 25 checkout | Placement password has the same shape and verifier | E2E-45-01 |

The account-Order refusal (33) and the guest-order list without a reset control (44) are proved by `GuestPasswordRegenerationIT` and `RouteAccessIT`.

## Not applicable

AC2 prior recovery authorizations and AC3 SMS or email delivery have no store or adapter in the first release (implementation plan §7); E2E-45-01 asserts that a regeneration adds no `outbox_events` row to the Order. Performance: payload bounds are asserted only by the client projection; load belongs to Ticket 59.

## Sanity

The sanity subset is **E2E-45-01** (Chrome and Edge), **N-45-01** and `npm run probe` against the test API. It is the post-merge check on `dev`.

## Commands

From the worktree's `frontend`, with cluster 55433 up and the fat jar built.

```powershell
. "D:\Web Dev\medi-wish-bd\scripts\Use-DevTools.ps1"
$env:TEST_DB_HOST='127.0.0.1'; $env:TEST_DB_PORT='55433'; $env:PSQL='C:\Program Files\PostgreSQL\18\bin\psql.exe'
npx playwright test --grep "@t45"
npx playwright test --grep "@cross-(08|25|30|34)-45"
npx playwright test --grep "E2E-45-01"                         # sanity
npx vitest run --project unit tests/guestHelpers.test.ts
```

Before the story closes, run on Chrome and Edge: `@t45`, `@t44`, `@t34`, `@t30`, `staffRoles`, the backend focused tests named by the plan, `npm run verify` and N-45-01. After the merge into `dev`, run only the Sanity set.

## Verification

**Focused story-close run, 2026-12-08, `3fa0290` plus the Ticket 45 working changes.** Native Windows, cluster 55433, jar rebuilt with `.\mvnw.cmd -o -q -DskipTests package`, ports 18115/3115 busy in another session, so `MEDI_WISH_TEST_PORT_SHIFT=30` (18145/3145; no code change); `TEST_DB_HOST`, `TEST_DB_PORT` and `PSQL` set. Playwright and the build never ran together.

| Command (from `frontend` unless noted) | Result |
| --- | --- |
| Backend unit (`backend`): `.\mvnw.cmd -o -q test` | 1,633 passed |
| Backend IT (`backend`), throwaway `TEST_DB_*` role: `.\mvnw.cmd -o verify "-Dtest=NoSuchTest" "-Dsurefire.failIfNoSpecifiedTests=false" "-Dit.test=GuestPassword*IT,StaffOrder*IT,Guest*IT" "-Dspring-boot.repackage.skip=true"` (role dropped afterwards) | 57 passed |
| `npm run lint`, `npm run typecheck`, `npm run build` | clean; build passed |
| `npx vitest run` (unit, `TEST_DB_HOST`/`TEST_DB_PORT` set) | 99 files, 2,446 passed; the 4 focused files 127 passed |
| `npx playwright test --grep "@t45"` (Chrome and Edge) | 34 passed, 2 skipped (E2E-45-30 without `MEDI_WISH_DEMO_DIR`) |
| `npx playwright test --grep "@t34\|@t44\|@t30\|@cross-(08\|25\|30\|33\|34\|44)-45"` | 107 passed, 9 skipped (demo cases, Chrome-only cases on Edge) |
| `npx playwright test tests/browser/staffRoles.spec.ts` plus E2E-45-30 with `MEDI_WISH_DEMO_DIR` outside the repository | 118 passed; `steps.txt` 8 PASS lines per browser |
| N-45-01 and `npm run probe` under `startTestApi` (`MEDI_WISH_API_URL` set) | 2 passed, 0 skipped; liveness and readiness `up` |
| In-app browser walk-through (synthetic data on the test API and `next start`) | the section, dialog, inline validation errors and result panel read cleanly; focus moves to the result heading; the password shows once with a live region and **Done** removes it, reloads once and returns focus to **Regenerate**; 375 px and desktop have no overflow |

Review: five implementation review rounds (Sonnet reviewers); round 4 found one frontend gap (a new command id per dialog opening, fixed with a test), round 5 was clean on backend and frontend. Two minor round-5 notes stay open as follow-ups: re-enabling the fields after a refused retry that followed an uncertain answer, and the 64-character `request_id` bound.

Observation, not a Ticket 45 defect: in the desktop app's browser pane a command posted after the 10-second test access token expired got a `401` from refresh and signed out. Ticket 34's **Confirm** does the same there, while curl and Playwright Chrome/Edge refresh normally (`[200,200]`), so it is pane-specific and pre-existing; recorded as a follow-up.

**Post-merge sanity on `dev` (2026-12-08, merge `560fac0`, jar rebuilt with `mvnw -o -q -DskipTests package`, `MEDI_WISH_TEST_PORT_SHIFT=30`).** `npx playwright test --grep "E2E-45-20"`: 2 passed (Chrome 5.5 s, Edge 3.9 s). With an API started through `startTestApi` (throwaway 55433 schema, `MEDI_WISH_API_URL` set): the staffGuestPassword Node test (now `tests/guestOrders.integration.test.ts`) 2 passed (ran, not skipped); `npm run probe` `{"liveness":"up","readiness":"up"}`. The API was stopped and its role, schema and folders removed.

## Deviations while writing the specs

- Reviewers ran on Sonnet because Opus and Fable were at their limit; the plans were written in this session; the backend changeset was started before the E2E review closed.
- The implementation review loop reached its 5-round limit with one clean round instead of two consecutive clean rounds.
- Notification side effects are asserted through the outbox only; the overlong note is checked as truncated by `maxlength`; the open dialog is asserted with `:modal`.
- `anyPassword` matches only a whole password token (`(?<![0-9A-Z-])…(?![0-9A-Z-])`), because adjacent Tracking Numbers joined in `textContent` gave a false match.
- E2E-45-05 pushes a `command` marker before the aborted record click (an aborted response fires no event); E2E-45-10, E2E-45-15 and the accessibility spec await the detail reload after **Done**, **Cancel** and Forward before navigating again.
