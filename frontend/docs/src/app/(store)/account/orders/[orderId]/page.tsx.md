# `src/app/(store)/account/orders/[orderId]/page.tsx`

Store route `/account/orders/{orderId}` (Ticket 33). The segment is the opaque Order UUID (D3), never the Tracking Number. `generateMetadata` reads the generic `orders.detailTitle` ("Order details"), so no Order value reaches the document title, with `robots: noindex, nofollow`; the page renders [`OrderDetail`](../../../../../orders/OrderDetail.tsx.md) inside `<main class="container page narrow stack">`, which reads the id with `useParams`.

Verification: [`tests/OrderDetail.test.tsx`](../../../../../../tests/OrderDetail.test.tsx.md), `npm run build` and the Ticket 33 browser specs.
