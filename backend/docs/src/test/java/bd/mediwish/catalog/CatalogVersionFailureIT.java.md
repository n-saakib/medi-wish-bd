# `CatalogVersionFailureIT.java`

Ticket 20 T5/T6 (U6, AC2 recovery). The run role (owner of the table) has `UPDATE` on `catalog_version` revoked, a real PostgreSQL permission error; the grant is restored in `finally`. Each case then returns the existing `500 INTERNAL_ERROR` envelope with nothing committed and the catalog version unchanged, so no committed-but-invisible change exists, and the same request succeeds once the grant is back. Tags `integration`, `recovery`.

- **Product edit:** the Product row and its change history are unchanged; the retry advances the Product version, its history and the catalog version by one.
- **Image upload** (`ProductImageTestApi`): no `product_images` row commits, and the object written before commit is compensated, so the image path is absent and the storage file count is unchanged; the retry with the same image id returns `201`, stores the object and raises the catalog version by one.
- **One-row catalog import** (`CatalogImportTestApi`, a CSV update row renaming one Product): the Product row and its change history are unchanged and no `catalog_imports` row commits; the retry with the same import id applies, renames the Product and raises the catalog version by one.

Helpers `revoke`/`grant`, `row` (the Product as JSON), `changes` and `imageRows` read through the guarded `TestDatabase`.
