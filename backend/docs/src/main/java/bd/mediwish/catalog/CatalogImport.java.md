# CatalogImport.java

Read-only JPA mapping of one `catalog_imports` row (`file_sha256` is mapped as JDBC `CHAR` so Hibernate schema validation accepts the `CHAR(64)` column, as in `ProductImage`): the client import id, lowercase SHA-256 of the file bytes, time, optional actor, request id and the created/updated/unchanged/price-cells-ignored counts. Rows are written only through the native claim and complete statements of `CatalogImportRepository`, so the entity exposes getters and no setters. It holds no file name, cell value or Product name.
