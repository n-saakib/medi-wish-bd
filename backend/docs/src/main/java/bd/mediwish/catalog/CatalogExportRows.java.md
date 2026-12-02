# `CatalogExportRows.java`

Pure functions for the fixed catalog exchange schema shared with the Ticket 21 import. `HEADERS` lists the 15 column names in order: `id`, `kind`, `name`, `brand_name`, `generic_name`, `dosage_form`, `manufacturer`, `category`, `sale_unit`, `description`, `require_validation`, `active`, `selling_price`, `mrp`, `version`.

`row(Product)` maps stored fields only (no derived effective price or Discount, deferred to Ticket 22.01). Every cell is text: lowercase UUID, enum name, `true`/`false`, `Money.toString()` (scale kept, e.g. `11.50`) and version digits. `null` becomes an empty cell. Category is the category name.

`TEXT_COLUMNS` holds zero-based indexes 2-9, the eight free-text columns. `guard` prefixes one `'` when the first character is `=`, `+`, `-`, `@`, tab, CR, LF, the full-width `＝` `＋` `－` `＠`, or `'` itself, following OWASP CSV Injection guidance. Guarding a leading `'` makes the rule reversible: the Ticket 21 importer strips exactly one leading `'` from these CSV columns. Only the CSV sink applies the guard.
