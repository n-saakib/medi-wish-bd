# Ticket 18 E2E development contract

Test-first preparation on 2026-12-01 in `ticket-18-discounted-homepage`, at revision `00accb4` with uncommitted test files. These tests were written before any Ticket 18 production code, from the e2e test plan and the fixed contract (`.scratch/launch-reconciliation/ticket-drafts/18 - Show currently discounted Products on the homepage/18-e2e-test-plan.md` and `evidence/2026-11-30-contract-decisions.md`, in the ignored planning folder). A failing pre-implementation run is not a defect in the tests.

## Accepted behavior under test

- **API.** `GET /api/discounted-products` is anonymous and takes no parameters (unknown ones are ignored). It answers `200 {"items": [...]}` with 0 to 5 Ticket 17 public cards, each with a non-null `price.discount`, `Cache-Control: no-store`, a request id and no cookie. No paging fields.
- **Eligibility.** An active, priced Product with a Ticket 16 Discount applied today. Deactivated Products are never listed (unpriced Products are always inactive; the null-price filter itself is proven by backend `R1-03`); a Product in a deactivated Category stays listed (D-4). Product and Category Discounts never stack.
- **Order.** Biggest saving share of the selling price first, exactly; then Product name without case. Id order is not judged here.
- **Page.** `/` renders `<section id="offers">` with the h2 `Offers` and the shared product cards, server-side, after the hero and Categories. No "See all", no purchase control, no Most Sold. With no offers, or when the offers read fails, the section is not rendered and `/` still answers 200.

## Files

Ticket 71 merged the home offers browser specs into [`homeSections.spec.ts`](tests/browser/homeSections.spec.ts.md), which also holds Ticket 49's cases; E2E-18-15 is in [`storefront.spec.ts`](tests/browser/storefront.spec.ts.md). The helpers are [`homeOffersSupport.ts`](tests/browser/homeOffersSupport.ts.md) (contract, reset, locators, card facts), unit-tested by [`catalogHelpers.test.ts`](tests/catalogHelpers.test.ts.md).

| Case | Tags (plus `@t18`) | Projects |
| --- | --- | --- |
| E2E-18-05, 06, 10, 21: one price on every page, reload and End now | `@t18-T5`, `@t18-ui`, `@smoke`, `@cross-16-18`, `@cross-17-18` | both |
| E2E-18-16, 17: keyboard order, headings and image names | `@t18-T7`, `@t18-ui` | both |
| E2E-18-18: fit at 320, 375, 768 and 1280 px | `@t18-T7`, `@t18-ui` | both |
| E2E-18-19, 20: failed offers read or API (second `next start` on port 3117) | `@t18-T6`, `@t18-ui`, `@regression` | Chrome |
| E2E-18-15 (`storefront.spec.ts`): markup stays text on the offer card | `@regression` | Chrome |

API rules (E2E-18-01 to 04) and other removed cases are proved by backend and component tests. [matrix.spec.ts](tests/browser/matrix.spec.ts.md) has a Tab walk that leaves out links that are both `aria-hidden="true"` and `tabindex="-1"`.

## Targeting during development

From the worktree's `frontend`, with cluster 55433 running, `TEST_DB_HOST=127.0.0.1`, `TEST_DB_PORT=55433`, `TEST_DB_ADMIN=postgres` and `PSQL` set in the same process, a fresh `backend\target\medi-wish.jar`, and ports 18115, 3115, 3116 and 3117 free.

| Work in progress | Command |
| --- | --- |
| Helpers only | `npx vitest run --project unit tests/catalogHelpers.test.ts` |
| One behavior | `npm run test:browser -- --project=chrome --grep "E2E-18-18"` |
| Page | `npm run test:browser -- --project=chrome --grep "@t18-ui"` |
| Plan task gates | `--grep "@t18-T5"`, `"@t18-T6"`, `"@t18-T7"` |
| Failure cases | `--grep "E2E-18-19"` (needs port 3117) |
| Whole story, both browsers | `npm run test:browser -- --grep "@t18"` |

`--project` takes one or more names, so write `--project=chrome` when file paths follow it.

## Deliberate choices

- **Reset to zero offers.** Each case that counts offers resets first: `resetOffers` ends every date-active Discount through the Admin list and "End now" routes, and the case then creates only what it needs. The keyboard and layout cases share one fixture. The run has one worker, so no other file's tests run in between. Scheduled Discounts are not touched.
- **Presence before absence.** Each absence assertion follows a presence assertion in the same test, so no case passes before the feature exists.
- **Image names.** The card's image link is `aria-hidden` (the name link names the card), so E2E-18-17 reads `alt` and `aria-label` attributes instead of accessible names.
- **No offer text.** The journey case checks that no "offer" text remains once the offers end.
- **Failure adapter.** `homeSections.spec.ts` has its own adapter: it forwards every path to the real API and fails one homepage read or drops the whole API, on port 3117.

## Verification

**Final cumulative run.** 2026-12-01, `00accb4` plus the uncommitted Ticket 18 implementation. Jar SHA-256 `9D79136F…0710F677`, Next `BUILD_ID` `eW7fER3YiVuByOhJAABwV`. The full `browser.ps1` run (`npm run test:browser`, `chrome` and `msedge`) had these results:
- **Totals.** 1,238 passed, 8 skipped, 0 failed, 0 flaky, 53.4 min. The skips are the four opt-in demo specs per browser.
- **Ticket 18.** All 50 `@t18` tests passed on their first attempt, covering E2E-18-01…22 on both browsers.
- **Cross-story.** `@cross-16-18` 22/22 and `@cross-17-18` 14/14 passed.
- **Existing specs that load `/`.** These passed unchanged: journey, matrix, storefront pages, accessibility, outage and regression.
- **Integration.** 9 files and 15 tests passed, including FI-01. The probe reported up/up.
- **Unit.** 44 files and 1,132 tests passed. Lint and typecheck were clean.

Details are in the Ticket 18 evidence file `2026-12-01-t8-verification.md`.

**Test-first preparation.** 2026-12-01, `00accb4` plus the uncommitted test files only:

- **Static checks.** tsc and eslint clean; the unit test 5 passed; `--list --grep "@t18"` 50 tests in 6 files.
- **Existing home specs on Chrome.** Green with the matrix edit: 33 passed, then a 6-test rerun of journey and matrix after a port collision with another worktree.
- **Chrome `@t18` run.** 24 failed, 1 did not run (E2E-18-20). API cases got `401`; page cases did not find `section#offers`.

The details are in the Ticket 18 evidence file `2026-12-01-e2e-preparation.md`.

These preparation results showed only that the tests were wired correctly and failed for the right reason; the final cumulative run above is the evidence that the feature works.
