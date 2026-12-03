# `tests/browser/searchRegression.spec.ts`

Source: [`../../../tests/browser/searchRegression.spec.ts`](../../../tests/browser/searchRegression.spec.ts)

Ticket 19 T6 regression, security and keyboard tests for the header box and `/search`.

- **E2E-19-17** (`@t19-ui @regression`) R1 end to end: an older query held by `holdSearch` is cancelled by the newer one, and after the held request ends the suggestions and results, heading, count and stored query stay on the newer text. The page never receives the older answer in the browser; the guard that drops an older answer arriving anyway is proven in [`useProductSearch.test.tsx`](../useProductSearch.test.tsx.md) with a fake that ignores the abort.
- **E2E-19-18** (`@regression @cross-14-19`) inactive and never-priced Products are in no API list for any bucket or sort (`@t19-api`), and a reactivated Product appears in the API and on the page without a reload (`@t19-ui`).
- **E2E-19-19** (`@t19-ui @regression @security`) a full journey (type, Enter, filter, Next, open a Product, Back, reload, a 1-letter text and a failed search) leaves the query in no page or request URL, console line, cookie, `localStorage`, history state, other `sessionStorage` entry or API log, raw or percent-decoded; positive checks prove the POST bodies and the session entry hold it.
- **E2E-19-20** (`@t19-ui @security`) a Product name and description with markup are text in suggestions and cards; a markup query is text in the heading, empty state and after a reload, and nothing executes.
- **E2E-19-21** (`@t19-ui @regression`) typing a new query aborts the held older request (`ERR_ABORTED`) and the newer one succeeds.
- **E2E-19-22** (`@t19-ui`) arrows move `aria-selected` and `aria-activedescendant` while focus stays in the input, and Enter opens the active Product; Escape closes the list and keeps the text, ArrowDown reopens it, Tab reaches the Search button and Enter on it opens `/search`.
- **E2E-19-28** (`@security`) a registered Customer searches on `/search` (the session entry holds the text), then signs out from `/account`: on `/` the header box is empty and the `mediwish.search` entry is gone. A second Customer then registered in the same browser context sees an empty box and the prompt on `/search`, no stored entry, and the first text nowhere in the page.

Tags: `@t19`, `@t19-T6` plus the per-test tags above (11 tests per project).

Written test-first on 2026-12-01; the implementation is now present, and current results are in the [Ticket 19 E2E report](../../ticket-19-e2e.md).
