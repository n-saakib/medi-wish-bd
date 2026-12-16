# `src/app/(staff)/staff/reports/page.tsx`

Source: [source](<../../../../../../src/app/(staff)/staff/reports/page.tsx>).

Staff route `/staff/reports` (Ticket 50). `generateMetadata` reads `staffReports.title` ("Reports") with `robots: noindex, nofollow`; the page renders [`ReportsView`](../../../../reports/ReportsView.tsx.md) inside `<main class="container page stack">`. The period is not in the URL, so a reload shows the last 30 days.

Verification: [`tests/ReportsView.test.tsx`](../../../../../tests/ReportsView.test.tsx.md), `npm run build` and the Ticket 50 browser specs ([ticket-50-e2e.md](../../../../../ticket-50-e2e.md)).
