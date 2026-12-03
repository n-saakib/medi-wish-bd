# `src/app/(staff)/staff/products/import/page.tsx`

Source: [`src/app/(staff)/staff/products/import/page.tsx`](../../../../../../../src/app/(staff)/staff/products/import/page.tsx)

The `/staff/products/import` route (Ticket 21) mounts [`CatalogImport`](../../../../../catalog/CatalogImport.tsx.md). Its server metadata titles the page with `catalogImport.title` ("Import products").

The static `import` segment takes precedence over the sibling dynamic `[productId]` segment, as `new` does: `next build` lists `/staff/products/import` as a static route and `/staff/products/[productId]` as the only dynamic one, and the prerendered page's title is "Import products · Medi Wish". `next.config.ts` already sends `Cache-Control: no-store` for `/staff/:path*`.
