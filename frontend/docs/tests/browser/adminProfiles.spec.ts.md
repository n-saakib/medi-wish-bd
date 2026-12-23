# `tests/browser/adminProfiles.spec.ts`

Source: [`../../../tests/browser/adminProfiles.spec.ts`](../../../tests/browser/adminProfiles.spec.ts)

## Purpose

Ticket 13's Admin profile search and detail on **Users and roles**, with the privacy and demotion checks of the Users pages (shared with Ticket 08).

## Cases

| ID | Project | Checks |
| --- | --- | --- |
| E2E-13-01, `@smoke` | both | The Admin searches by username, mobile and email; results hold no contact or birth date; the detail shows the profile and all three addresses, also after reload; the access rows are recorded. |
| E2E-13-03 (also 08-45) | both | Roles tab (username prefix, open, back, forward) and Profiles tab (mobile, email, partial username): names, contacts, credentials, tokens, search terms and address values stay out of request URLs, page URLs, storage, console and API log. Lists show no contact or password; a detail shows only its own person's contacts. |
| E2E-13-04 (also 08-44) | Chrome | The Super Admin demotes a second Admin: a role save from their open page goes to sign-in and changes nothing; their open search and profile screens are removed. |
| E2E-13-09 | both | Keyboard only: tabs, search, 21 results over two pages, Open; labels, focus rings and 44 px targets (180 s limit). |
| E2E-13-10 | both | Maximum-length unbroken and Bengali values fit 375 and 1280 px. |

## Data and limits

Users are synthetic and made through the API ([`apiSession.ts`](apiSession.ts.md), [`addressSupport.ts`](addressSupport.ts.md), [`profileSupport.ts`](profileSupport.ts.md), [`adminProfileSupport.ts`](adminProfileSupport.ts.md)). Admin roles are granted with the fixtures in [`support.ts`](support.ts.md).
