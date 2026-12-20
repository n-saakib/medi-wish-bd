# `tests/metadata.test.ts`

Source: [`tests/metadata.test.ts`](../../tests/metadata.test.ts)

Ticket 65 U-F10. `generateMetadata` of the root layout (title and description), the sign-in, cart, staff Orders and delivery pages runs in `bn` and then `en` over the real catalogs, with `next-intl/server` reduced to a lookup in the active locale's catalog. The title (and description) must equal the matching catalog value, and the two locales must differ (the brand-only title is checked through the description). Red until T2 creates `messages/bn.json`, and until T3 replaces the scaffold copy of English, which could not tell the two apart.
