# `tests/browser/notificationFailures.spec.ts`

Source: [`../../../tests/browser/notificationFailures.spec.ts`](../../../tests/browser/notificationFailures.spec.ts)

## Purpose

Ticket 52's failed customer messages and their follow-up on the staff Order pages, against the real frontend build, test API and test database. Both cases run on Chrome and Edge and carry `@t52`.

## Cases

| ID | Project | Checks |
| --- | --- | --- |
| E2E-52-01, `@smoke` | both | The **Failed messages** tab lists the failed Orders only; the alert and collapsed section, also after reload; the owning Customer sees nothing and is refused the staff read; confirming keeps the failure; an Admin reads the same; one **Mark followed up** sends exactly the open triple and the Order leaves the tab; a newer failure brings it back; no password, contact or message text in URLs, titles, storage, console or message markup. |
| E2E-52-21 | both | Keyboard only at 375 px: tab, row, alert, disclosure and **Mark followed up** with focus on the summary; a nine-row Order; a failed read with **Try again**; the empty tab; no overflow at 375 and 1280 px. |

## Data and limits

Failures are seeded in SQL ([`notificationFailureSeeds.ts`](notificationFailureSeeds.ts.md)); shared helpers are [`notificationFailuresSupport.ts`](notificationFailuresSupport.ts.md). Refused actors and bodies, the follow-up bounds, no-replay and the API log are covered by the backend tests.
