# `tests/browser/searchRegression.spec.ts`

Source: [`../../../tests/browser/searchRegression.spec.ts`](../../../tests/browser/searchRegression.spec.ts)

Ticket 19 T6 regression, security and keyboard tests for the header box and `/search`.

- **E2E-19-17** (`@t19-ui @regression`) an older response held by `holdSearch` never replaces newer suggestions or results; heading, count and the stored query stay on the newer text.
- **E2E-19-18** (`@regression @cross-14-19`) inactive and never-priced Products are in no API list for any bucket or sort (`@t19-api`), and a reactivated Product appears in the API and on the page without a reload (`@t19-ui`).
- **E2E-19-19** (`@t19-ui @regression @security`) a full journey (type, Enter, filter, Next, open a Product, Back, reload, a 1-letter text and a failed search) leaves the query in no page or request URL, console line, cookie, `localStorage`, history state, other `sessionStorage` entry or API log, raw or percent-decoded; positive checks prove the POST bodies and the session entry hold it.
- **E2E-19-20** (`@t19-ui @security`) a Product name and description with markup are text in suggestions and cards; a markup query is text in the heading, empty state and after a reload, and nothing executes.
- **E2E-19-21** (`@t19-ui @regression`) typing a new query aborts the held older request (`ERR_ABORTED`) and the newer one succeeds.
- **E2E-19-22** (`@t19-ui`) arrows move `aria-selected` and `aria-activedescendant` while focus stays in the input, and Enter opens the active Product; Escape closes the list and keeps the text, ArrowDown reopens it, Tab reaches the Search button and Enter on it opens `/search`.

Tags: `@t19`, `@t19-T6` plus the per-test tags above (10 tests per project).

Written test-first on 2026-12-01 before the search route, header box and `/search` page existed; it is expected to fail until Ticket 19 is implemented. It has not been run against a browser yet; see the [Ticket 19 E2E report](../../ticket-19-e2e.md).
