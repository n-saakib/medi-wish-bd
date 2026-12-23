# `CatalogVersionFailureIT.java`

Ticket 20 T5/T6 (U6, AC2 recovery). The run role (owner of the table) has `UPDATE` on `catalog_version` revoked, a real PostgreSQL permission error; the grant is restored in `finally`. Each case then returns the existing `500 INTERNAL_ERROR` envelope with nothing committed and the catalog version unchanged, so no committed-but-invisible change exists, and the same request succeeds once the grant is back. Tags `integration`, `recovery`.

- **Image upload** (`ProductImageTestApi`): no `product_images` row commits, and the object written before commit is compensated, so the image path is absent and the storage file count is unchanged; the retry with the same image id returns `201`, stores the object and raises the catalog version by one.

The Product edit case is in `CatalogVersionIT` and the one-row import case in `StaffCatalogImportIT`. Helpers `imageRows` and, from `CatalogVersionIT`, `revoke`/`grant` read through the guarded `TestDatabase`.
