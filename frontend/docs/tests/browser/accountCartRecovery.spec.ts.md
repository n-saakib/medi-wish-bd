# `tests/browser/accountCartRecovery.spec.ts`

Source: [`../../../tests/browser/accountCartRecovery.spec.ts`](../../../tests/browser/accountCartRecovery.spec.ts)

## Purpose

The account cart when something goes wrong. Split from [`accountCart.spec.ts`](accountCart.spec.ts.md) for length.

## Cases

| ID | Project | Checks |
| --- | --- | --- |
| E2E-24-07 | Chrome | A failed read and a failed merge are alerts whose Try again works by keyboard; a failed update keeps focus; a merge whose answer was lost is replayed, not doubled. |
| E2E-24-08 | Chrome | A closing account reads but cannot change its cart; controls stay focusable and inert; a guest cart waits and merges once the account is active again. |
| Blocked storage | both | With `sessionStorage` blocked a guest can add, the in-memory cart merges at sign-in and the account cart works without a page error. |

## Data and limits

- Failures are network errors injected for this page's cart requests only; the API and PostgreSQL stay up for the server-side checks.
- Helpers: [`cartSupport.ts`](cartSupport.ts.md).
