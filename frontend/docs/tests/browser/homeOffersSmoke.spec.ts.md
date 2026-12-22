# `tests/browser/homeOffersSmoke.spec.ts`

Source: [`../../../tests/browser/homeOffersSmoke.spec.ts`](../../../tests/browser/homeOffersSmoke.spec.ts)

Ticket 18 T7 smoke.

- **E2E-18-21**: an Admin's 10 % Discount shows as the only card on home at `৳108.00` with `10% OFF`; the card opens the Product at the same price; seeding and journey take under 30 s.
- **E2E-18-22** (`@cross-16-18`): a Moderator's Discount create answers 403 `ACCESS_DENIED` and a guest's 401 `AUTHENTICATION_REQUIRED`, so only the Admin's offer shows on home and in the API.

Tags: `@t18`, `@t18-T7`, `@t18-ui`, `@smoke`. This file runs last among Ticket 18 specs and leaves one image-less offer active (no cleanup), so later specs that open `/` see one card. Written test-first.

Dhaka midnight (2026-12-22): its `beforeAll` waits out 17:55–18:05 UTC (`waitUntilAwayFromDhakaMidnight`, [`dhakaMidnight.ts`](dhakaMidnight.ts.md)) instead of failing; a CI run that crossed the window failed every test that started in it.
