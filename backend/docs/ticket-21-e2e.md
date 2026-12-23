# Ticket 21 backend acceptance tests

Integration tests for the staff catalog import (`POST /api/staff/catalog-imports/preview` and `POST /api/staff/catalog-imports`) through real multipart HTTP and PostgreSQL 18, on a temporary role and schema of `medi_wish_test`. The class pages hold the details; the browser tests are in the frontend [Ticket 21 page](../../frontend/docs/ticket-21-e2e.md).

| Tests | Tags | Observable contract |
| --- | --- | --- |
| [`CatalogImportMigrationIT`](src/test/java/bd/mediwish/catalog/CatalogImportMigrationIT.java.md) | `integration` | Changeset `021-catalog-imports` upgrades empty and occupied schemas and enforces the import constraints. |
| [`StaffCatalogImportIT`](src/test/java/bd/mediwish/catalog/StaffCatalogImportIT.java.md) | `integration`, `contract`, `security` | T5-T7: preview, apply and replay of CSV and XLSX; rows refused exactly where the same single edit is refused; a Moderator's price cells never change prices; every file hazard is refused and the service stays ready; logs and error bodies hold no file names or cell values; 1,000 update rows stay within their statement bounds (V-5). |
| [`CatalogImportDerivedIT`](src/test/java/bd/mediwish/catalog/CatalogImportDerivedIT.java.md) | `integration`, `contract`, `security` | Tickets 21, 22 and 22.01: a just-exported CSV or XLSX previews and applies with every row unchanged for an Admin and a Moderator; derived cells never reach a price; a value that starts like a formula is refused as `FORMULA`. |
| [`ConcurrentCatalogImportIT`](src/test/java/bd/mediwish/catalog/ConcurrentCatalogImportIT.java.md) | `integration`, `recovery` | T6 (AC3), barrier-started and repeated: the same id and file give one import and the same report; different ids with the same creating file create once; an import and a single edit never lose an update; two imports locking the same Products in opposite file order never deadlock. |

Shared helpers: [`CatalogImportTestApi`](src/test/java/bd/mediwish/catalog/CatalogImportTestApi.java.md) (multipart calls, actors, fixtures) and [`ImportFixtures`](src/test/java/bd/mediwish/catalog/ImportFixtures.java.md) (CSV text and synthetic XLSX packages with optional hazards). No binary workbook from a real spreadsheet tool is committed.

Run them inside a temporary-role script (see the implementation plan §2.4), for example:

```powershell
.\mvnw.cmd -o verify "-Dtest=NoSuchUnitTest" "-Dsurefire.failIfNoSpecifiedTests=false" "-Dit.test=CatalogImport*IT,StaffCatalogImportIT,ConcurrentCatalogImportIT"
```

Verification as of 2026-12-01, at `00accb4` plus the uncommitted Ticket 21 working tree: all of these classes pass. `CatalogImportQueriesIT` applied 1,000 rows in about 6.7–7.4 s, so the margin under the 8 s bound and the 10 s frontend timeout is thin. The full cumulative `verify` on the merged final revision has not run yet. The ticket's `evidence/` folder holds the record. Ticket 68 later merged some of the classes named in this record.
