# CatalogImportTestApi.java

Real multipart HTTP companion to `CatalogTestApi` for the two catalog import routes. `preview(actor, name, bytes)` posts one `file` part to `/api/staff/catalog-imports/preview`; `apply(actor, id, name, bytes)` adds the `id` part and posts to `/api/staff/catalog-imports`. A null actor sends no token. Requests time out after 120 s unless `requestTimeout(duration)` shortens it. Every response is checked for `Cache-Control: no-store` and a server `X-Request-ID`, like `ProductImageTestApi`.

`start(...)` passes optional launch sources (for example `MovableDiscountCalendar`) and the JDBC socket timeout to `CatalogTestApi`. `report(response)` requires 200 and returns the report map. `counts()` reads the row counts of `products`, `product_changes` and `catalog_imports`, the tables an import may change.

Row builders produce synthetic template rows: `createRow(kind, name, category)` fills the required create cells; `updateRow(view, changes)` reproduces a staff Product view (including its version, category name and prices) and applies the changes. `csv(rows)` quotes every filled cell; `xlsx(rows)`, `workbook(rows)` and `sheet(rows)` reuse `ImportFixtures`, so XLSX hazards and formula cells can be added to the same rows.
