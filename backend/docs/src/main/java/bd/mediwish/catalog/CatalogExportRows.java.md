# `CatalogExportRows.java`

Pure functions for the fixed catalog exchange schema shared with the Ticket 21 import. `HEADERS` is `CatalogImportRules.COLUMNS`, the import template's 15 column names in order: `id`, `version`, `kind`, `name`, `brandName`, `genericName`, `dosageForm`, `manufacturer`, `category`, `saleUnit`, `description`, `requireValidation`, `active`, `sellingPrice`, `mrp`. Sharing one list means an exported file imports again with every row UNCHANGED.

`row(Product)` maps stored fields only (no derived effective price or Discount, deferred to Ticket 22.01). Every cell is text: lowercase UUID, enum name, `true`/`false`, `Money.toString()` (scale kept, e.g. `11.50`) and version digits. `null` becomes an empty cell. Category is the category name.

`TEXT_COLUMNS` is `CatalogImportRules.TEXT_COLUMNS`, zero-based indexes 3-10 (`name` to `description`), the eight free-text columns. `guard` prefixes one `'` when the first character is `=`, `+`, `-`, `@`, tab, CR, LF, the full-width `＝` `＋` `－` `＠`, or `'` itself, following OWASP CSV Injection guidance. Guarding a leading `'` makes the rule reversible: a CSV import removes exactly one leading `'` from these columns (`CatalogImportRules.parse(sheet, true)`). A value that then still starts with `=`, `+`, `-` or `@` is refused on import as `FORMULA` (decision D9 kept). Only the CSV sink applies the guard.
