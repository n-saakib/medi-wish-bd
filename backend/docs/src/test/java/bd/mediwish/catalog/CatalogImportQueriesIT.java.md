# CatalogImportQueriesIT.java

T7 resource test (`integration`). Inserts 1,000 synthetic equipment Products by SQL, then previews and applies a CSV of 1,000 update rows as a Moderator, counting Hibernate prepared statements.

- Preview uses at most 10 statements (no query per row).
- V-5: the apply finishes in under 8 s; the elapsed time, apply statement count and statements per row are printed as `Catalog import V-5: ...` for the evidence file, with every query run at least once per row and its total execution time.
- A CSV of 1,000 create rows with long descriptions, just under the 3 MiB multipart file limit, previews without error.

Results on 2026-12-01 (local cluster 55432, preview 5 statements; the 3 MiB preview of 3,141,030 bytes passes):

- Before any fix: V-5 apply 46.6 s, 7.01 statements per row.
- `CatalogImportService` flush mode `COMMIT` while locking plus flush-and-clear per row: 15.6 s, 9.01 statements per row (fails).
- Import-only `ProductService` commands that build no Product view: 6.7 s and 7.4 s in two clean runs, 6.01 statements per row (passes); an earlier run while other worktrees' builds were active took 9.5 s. The margin under 8 s is small.
- The six statements per row are two Product selects (the lock and the command's own lock), a Category select (the lazy proxy is initialised again after each clear), a `product_changes` select (`save` merges because the change id is assigned), the Product update and the history insert.
