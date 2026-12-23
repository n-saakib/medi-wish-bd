# `tests/browser/productImages.spec.ts`

Source: [`../../../tests/browser/productImages.spec.ts`](../../../tests/browser/productImages.spec.ts)

## Purpose

The Images card of the staff Product page and the public image routes, in the real browser against the packaged API, PostgreSQL, local storage and the built Next image optimizer.

## Cases

| ID | Project | Checks |
| --- | --- | --- |
| E2E-15-14, 15-17, 15-18, 15-19, `@smoke` | both | A Moderator uploads, makes main, replaces with a JPEG, describes and removes; dialogs close before the request; reloads keep the result; image commands leave the Product version and history; a Product edit still saves; a Customer upload is refused. |
| E2E-15-15, 15-16 | both | A wrong size, type or extension sends nothing, a fake PNG is refused by the server, nothing is stored and focus goes to the message; exactly 3 MiB is accepted; a refused replacement keeps the old image; a new choice drops a failed upload; the file input is empty after each choice. |
| E2E-15-20 | both | Upload, dialog, description, make main and remove by keyboard, with modal focus, Escape and focus return. |
| E2E-15-21 | both | Card and dialog at 375 and 1280 px: no horizontal scroll, two or four columns, 44 px targets. |
| E2E-15-23 | Chrome | A role removed on an open page refuses the upload; every staff image route refuses a demoted token and nothing changes. |
| E2E-15-24 | both | A 2.5 MB upload with an expired token refreshes once and saves one image from the same bytes. |
| (no ID) | Chrome | Pending description, make main and remove each send one command; a refused one keeps the images; the card stays off until the list refresh after an upload ends. |
| E2E-15-39 | Chrome | An upload and a replacement whose saved answer is lost are retried with the same id and leave one image. |
| (no ID) | Chrome | An order change and a removal made in another session show the message and the current images. |
| E2E-15-09, `@security` | Chrome | The optimizer refuses other hosts, paths, queries, widths and qualities, and makes no connection to a reachable origin on a refused port. |
| E2E-15-25 | Chrome | The very next API and optimizer request for a removed or replaced image is `404`; the cache headers allow 60 s at most. |

## Data and limits

- Each case makes its own category and Product; images come from [`imageFixtures.ts`](imageFixtures.ts.md) and [`productImageSupport.ts`](productImageSupport.ts.md).
- A `beforeEach` init script wraps `window.fetch` to keep the exact multipart body of every upload, because Chromium omits file bytes from request events. It never alters a request or answer.
- Routes only hold or drop requests; each is removed at the end of its step.
- The token-expiry case waits out the test API's 10 s access token.
- Upload limits, storage faults and races are backend tests; component states are component tests.
