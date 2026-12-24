# `tests/browser/accountRecovery.spec.ts`

Source: [`../../../tests/browser/accountRecovery.spec.ts`](../../../tests/browser/accountRecovery.spec.ts)

## Purpose

Ticket 07's Admin-assisted Account recovery: the card and check dialog on the Admin user page and the public `/recover-access` page, against the real frontend build, test API and test database.

## Cases

| ID | Project | Checks |
| --- | --- | --- |
| E2E-07-01, `@smoke` | both | In a Los Angeles browser: an Admin confirms identity, the Customer completes with normalized input, earlier sessions end, only the new password signs in and rotates, only the password changes, audit rows, then a mobile change needs the new password. No one-time-code control or reset route. |
| E2E-07-11 | both | The code is gone after Done, Escape, Cancel, reload and Back and is only in its issuing response; codes, passwords and contacts stay out of log, rows, storage, URLs and console; a replay carries no code. |
| E2E-07-08 | both | Empty submit, wrong code and a lost request (named to the recorder as unanswered on purpose) keep or clear the right fields; success leaves no typed value; a submit without JavaScript puts nothing in a URL. |
| E2E-07-03 | Chrome | A target turned DeliveryPerson, an Admin demoted with the dialog open and a Moderator get no code; a former Moderator can be recovered. |
| E2E-07-31 | both | Card, dialog and `/recover-access` by keyboard with focus rings and linked errors; no sideways scroll at 375 and 1280 px. |

## Data and limits

Every case registers its own accounts; no code, password or contact is printed. Field limits and copy are component tests (`tests/AccountRecoveryForm.test.tsx`, `tests/AccountRecoveryDialog.test.tsx`), and the API contract is proved by backend tests. Helpers: [`accountRecoverySupport.ts`](accountRecoverySupport.ts.md), [`apiSession.ts`](apiSession.ts.md), [`profileSupport.ts`](profileSupport.ts.md).
