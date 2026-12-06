# `tests/browser/adminProfiles.spec.ts`

Source: [source](../../../tests/browser/adminProfiles.spec.ts).

## Purpose

Ticket 13's read-only Admin profile journeys on stable Chrome and Edge. Fixtures save/stage through the real owner Profile APIs and create addresses through the owner Address API. Browser contexts separate people; only same-Admin search/detail pages share a context. Profile audit checks scope by synthetic subject UUID because both projects share a schema. Every absence assertion follows a positive UI wait; whole-surface privacy failures identify only kind/surface.

## Cases and tags

Every case carries `@t13` and a first-passing sub-ticket tag: `@t13-T5` for E2E-13-01–07, `@t13-T7` for E2E-13-08–10, and `@t13-T6` for E2E-13-12–13.

| ID | Additional tags | Behavior |
| --- | --- | --- |
| E2E-13-01 | `@cross-11-13`, `@cross-12-13` | Explicit username/mobile/email search, contact-free summary, all profile fields, ordered three-address book, reload and two PROFILE_VIEW rows. |
| E2E-13-02 | — | Empty state and one intercepted failed search recovered by Try again. |
| E2E-13-03 | — | Owner profile/address values, authentication secrets and three search texts absent raw/decoded from URLs, storage/history, console and API log; results omit contacts and birth date. |
| E2E-13-04 | `@regression`, `@cross-03-13`, `@cross-08-13` | Super Admin demotes a second Admin; old search and reloaded detail redirect to sign-in without profile values. |
| E2E-13-05 | `@regression` | A signed-in Moderator sees only existing role-page denial, no Profiles control or Profile region. |
| E2E-13-06 | — | Customer/DeliveryPerson redirected to Account from both Admin pages with no non-OPTIONS Admin API request. |
| E2E-13-07 | — | Deleted User's detail shows existing not-found boundary. |

Verified on 2026-10-25 at 505299c plus working changes: all seven UI cases passed on Chrome and Edge in the complete @t13-T5 rerun (16 total UI/API passes, exit 0, 1.6 minutes). No automatic screenshots, videos or traces; demo artifacts have their separate opt-in spec. The post-T7 complete @t13-T5 regression rerun also passed all 16 UI/API cases (exit 0, 1.8 minutes; total runner duration 136.35 seconds). Final T8 cumulative acceptance passed on 2026-10-26: 1,398 browser cases passed with eight expected opt-in demo skips across Chrome and Edge, exit 0.

Alert locators are scoped to the application main region: Next's route announcer also has role alert and must not count as a feature error or denial. The first complete T5 gate recorded 10 passes/6 failures (the same three UI locator failures on both projects). After correction, the complete gate passed; both attempt logs remain under backend/target/t13-run/t13-t5-browser-attempt1.log and t13-t5-browser-attempt2.log. The demo uses the same corrected scope; its explicit T8 execution passed in Chrome and Edge on 2026-10-26; see [demo evidence](adminProfilesDemo.spec.ts.md).

## T7 smoke, keyboard and compatibility

| ID | Tags | Behavior | Run state |
| --- | --- | --- | --- |
| E2E-13-08 | `@t13`, `@t13-T7`, `@smoke` | Owner API saves a full name; Super Admin searches/opens it, Moderator API detail receives bounded 403. Duration is recorded by the browser reporter without asserting an SLA. | Passed on Chrome and Edge, 2026-10-25. |
| E2E-13-09 | `@t13`, `@t13-T7` | 21 unique prefixed Customers; keyboard-only Roles/Profiles, labelled search, all 20 Open links, Next/Previous and detail navigation. Both page turns preserve focus in the pager; traversed targets have visible rings and dimensions at least 44 px. Ticket 07 (2026-12-06, test-first): on the detail page Tab also reaches the Account recovery card's **Start recovery check** with a ring and a 44 px target. | Passed on Chrome and Edge, 2026-10-25, before the Ticket 07 step. |
| E2E-13-10 | `@t13`, `@t13-T7` | Owner APIs create three addresses including maximum-length unbroken/Bengali fields. At 375/1280 px, results and detail fit the document/cards; table overflow is confined to its wrapper. Positive address waits precede layout checks. | Passed on Chrome and Edge, 2026-10-25. |

The layout case writes only explicit synthetic illustrative `t13-375.png` and `t13-1280.png` screenshots per browser under ignored Playwright test-results. Copy them immediately after the T7 gate before another browser run empties that directory; assertions, not screenshots, establish layout acceptance. No trace/video/automatic screenshot setting changes. T7 adds no probe or measurement helper and no unit cases; local keyboard/target checks observe browser behavior only.

T7 verification on 2026-10-25 at 505299c plus working changes: all six Chrome/Edge cases passed in the complete @t13-T7 gate (exit 0, 1.3 minutes; total runner duration 107.23 seconds). Runner/API logs are preserved under backend/target/t13-run/t13-t7-browser-attempt1.log and t13-t7-browser-attempt1-api.log; the post-T7 T5 pair is t13-t5-after-t7-browser-attempt1.log and t13-t5-after-t7-browser-attempt1-api.log. All four illustrations were copied before the next gate to the main ticket evidence/2026-10-25-t13-t7 directory as chrome-t13-375.png, chrome-t13-1280.png, msedge-t13-375.png and msedge-t13-1280.png; visual review found readable wrapping without clipping or overflow. Cleanup evidence t13-t7-final-browser-cleanup.txt confirms free ports, zero browser roles/schemas/connections and no task fixture directories. Final cumulative, smoke (22), regression (274) and explicit demo (2) gates passed on 2026-10-26, all exit 0; only normal-run demo skips remain expected.

## Sign-out privacy regression

E2E-13-12 (search) and E2E-13-13 (detail) carry `@t13`, `@t13-T6`, `@regression`, `@cross-03-13` and `@t13-signout`. Each loads real owner-created data, pauses the browser's logout request, and verifies search inputs/results and Profile/Addresses cards disappear before the logout response completes. A `finally` block releases the request, and the test waits for the staff sign-in page. No screenshots, traces or personal values are retained. These cases exercise the session boundary through the composed Admin pages.

Review verification on 2026-10-26 at 505299c plus working changes: the complete `@t13|@t08` browser gate passed 136 checks on Chrome and Edge, with two expected opt-in demo skips. E2E-13-12 and E2E-13-13 both passed in each browser. Frontend verify passed lint/typecheck, all 1,370 units and build; backend all 1,230 units and 138 affected integrations passed. This scoped correction does not repeat the historical full browser/compatibility acceptance run.
