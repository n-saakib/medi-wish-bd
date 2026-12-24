# `tests/browser/accountCart.spec.ts`

Source: [`../../../tests/browser/accountCart.spec.ts`](../../../tests/browser/accountCart.spec.ts)

## Purpose

The account cart and the guest-cart merge against the built Next server, the packaged API and PostgreSQL. Failures, a closing account and blocked storage are in [`accountCartRecovery.spec.ts`](accountCartRecovery.spec.ts.md).

## Cases

| ID | Project | Checks |
| --- | --- | --- |
| E2E-24-01, 24-03, 24-06, R-1, `@smoke` | both | A guest cart merges at registration and sign-in, sums once, survives reloads, a token refresh and a replay; sign-out empties the tab. |
| E2E-24-02 | Chrome | Add and steppers on home, category, search and the Product page use the account cart; web storage never holds it. |
| R-2, R-4 | both | The next Customer in the same tab never sees the earlier cart; an ended or revoked session keeps only unmerged guest lines. |
| R-3 | both | A duplicated tab replays the merge once; two tabs with different guest carts both merge. |
| E2E-24-04 conflicts | both | After a merge, /cart names a capped line, an unavailable Product, a full cart and a changed price; the notice survives a reload first. |
| E2E-24-05 notices | both | The same notices share one live region, fit at 320 and 1280 px, and are gone after the Customer leaves /cart. |
| E2E-24-05 price | Chrome | A price change is announced once across reloads; a deactivated Product can only be removed. |
| E4 | Chrome | A Product added while the session is restoring is merged once the session exists. |

## Data and limits

- Each case creates its own Customer and Products. Cases wait out Dhaka midnight first.
- Access tokens live 10 seconds, so no case counts raw requests (`recordAccountCart` leaves `401` attempts out).
- Time limits: 240 s for the merge journey and the surfaces case, 180 s for the shared device, 300 s for the notices.
- Helpers: [`cartSupport.ts`](cartSupport.ts.md).
