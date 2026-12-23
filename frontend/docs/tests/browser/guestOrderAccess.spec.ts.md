# `tests/browser/guestOrderAccess.spec.ts`

Source: [`../../../tests/browser/guestOrderAccess.spec.ts`](../../../tests/browser/guestOrderAccess.spec.ts)

## Purpose

Access to one guest Order: the optional emailed password (Ticket 32) and tracking with Tracking Number and password (Ticket 30), against the real frontend build, test API, database and capture providers.

## Cases

| ID | Project | Checks |
| --- | --- | --- |
| E2E-32-01, `@smoke` | both | Checkout with an email; one send, one email capture and no SMS with the password; reload, Back/Forward and leaving lose the password and button; the password opens `/track`; it is in no table, log or console. |
| E2E-32-04 | both | An Admin turns the option on and a Super Admin turns it off; checkout follows; an open confirmation can no longer send; a Moderator is refused. |
| E2E-32-21 | both | Email field, **Email it to me** and Store settings by keyboard at 375 and 1280 px. |
| E2E-30-01, `@smoke` | both | In a Los Angeles browser: each pair opens only its own Order; reload, Back, Forward and **Track another order**; times shown in Dhaka; nothing identifying in URL, title or console. |
| E2E-30-11 | Chrome | Crossed, wrong, unknown and account pairs answer alike; the sixth attempt is `429` for a known and an unknown number; no wrong password is stored. |
| E2E-30-16 | both | Tracking Number and password in no URL, title, console, history, storage, cached document or API log; a submit without JavaScript sends nothing to the API. |
| E2E-30-14 | Chrome | A second tab replaces the opened Order; the first shows that one after a reload. |
| E2E-30-21 | both | Keyboard journey, labels, focus and limit alert at 320 and 1280 px. |

## Data and limits

- The email option is one global setting; every change runs inside `withGuestEmailOption`, which restores it.
- The lookup limiter allows five attempts per Tracking Number and client in ten minutes, so attempts are counted per Order.
- No Tracking Number, password, cookie value, mobile or email is printed. Helpers: [`guestTrackingSupport.ts`](guestTrackingSupport.ts.md), [`cartSupport.ts`](cartSupport.ts.md), `guestPasswordEmailSupport.ts`.
