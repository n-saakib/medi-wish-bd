# `src/app/(staff)/staff/dashboard/page.tsx`

Source: [source](<../../../../../../src/app/(staff)/staff/dashboard/page.tsx>).

Staff route `/staff/dashboard` (Ticket 48). `generateMetadata` reads `staffDashboard.title` ("Dashboard") with `robots: noindex, nofollow`; the page renders [`DashboardView`](../../../../dashboard/DashboardView.tsx.md) inside `<main class="container page stack">`. Nothing is in the URL, so a reload shows the same current figures.

Verification: [`tests/DashboardView.test.tsx`](../../../../../tests/DashboardView.test.tsx.md), `npm run build` and the Ticket 48 browser specs ([ticket-48-e2e.md](../../../../../ticket-48-e2e.md)).
