# `tests/browser/cancellationRegression.spec.ts`

Source: [`../../../tests/browser/cancellationRegression.spec.ts`](../../../tests/browser/cancellationRegression.spec.ts)

Ticket 38 T6. **E2E-38-11** three cutoff changes through the UI leave seven Orders (Placed to Cancelled) unchanged and move only their §5 cells. **E2E-38-12** cancel × pickup from two browsers: a pickup before the confirm wins (`409`, reload, Out); a cancel before the pickup wins (`404`, "no longer assigned"). **E2E-38-13** a held customer cancel sends once; lost guest and staff answers recover by reload without a second POST; a lost settings answer shows an alert without reloading, and the saved value is read after a manual reload. **E2E-38-14** a markup reason is literal text for staff and absent from customer and guest pages, URLs, titles, storage, console and the API log; Order and setting answers are `no-store`. **E2E-38-15** a password regeneration ends guest access before a cancel (`401`, the sign-in notice); the new password cancels.

Tags: `@t38`, `@t38-T6`, `@regression`, `@recovery`, `@security`, `@cross-41-38`, `@cross-40-38`, `@cross-30-38`, `@cross-45-38`. Written test-first on 2026-12-13 ([`ticket-38-e2e.md`](../../ticket-38-e2e.md)); it fails at its first positive control until the Ticket 38 implementation lands.
