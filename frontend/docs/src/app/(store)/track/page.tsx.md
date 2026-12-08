# `src/app/(store)/track/page.tsx`

Store route `/track` (Ticket 30). `generateMetadata` reads `tracking.title` ("Track your order") with `robots: noindex, nofollow`; the page renders [`TrackOrder`](../../../orders/GuestTracking.tsx.md) inside `<main class="container page">`. Client-rendered: no Order data is rendered on the server, and [`next.config.ts`](../../../../next.config.ts.md) sends `Cache-Control: no-store` for it.

Verification: `tests/GuestTracking.test.tsx`, `npm run build` and the Ticket 30 browser specs.
