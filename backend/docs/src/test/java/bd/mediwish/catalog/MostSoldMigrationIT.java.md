# `MostSoldMigrationIT.java`

Source: [`src/test/java/bd/mediwish/catalog/MostSoldMigrationIT.java`](../../../../../../../src/test/java/bd/mediwish/catalog/MostSoldMigrationIT.java)

Ticket 49 E2E-49-21 (tags `integration`, `migration`), written test-first: changeset `049-most-sold` installs on an empty schema once with an all-null `most_sold_runs` row and an empty list, and a rerun is a no-op; the CHECKs refuse `id <> 1`, a partly null run row, `window_start >= window_end` and `units <= 0`, `product_id` is the key; and an upgrade from the changeset before it (found by id) over SQL-inserted Delivered Orders, lines and collections keeps every old row, the application's start applies 049, and the first run at `T0` stores the hand-counted ranking (A 6, B 4) while Orders outside the window, unpaid, voided or Cancelled count nothing. The class owns its schemas.
