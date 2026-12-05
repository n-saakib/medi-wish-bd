# CatalogImportRepository.java

Spring Data repository for `CatalogImport`. `insertIfAbsent` claims an import id with `INSERT ... ON CONFLICT (id) DO NOTHING` and returns 0 when the id exists. `existsCreatingImport` tells whether an earlier import of the same file bytes created Products (the partial unique index `uk_catalog_imports_creating_file` backs this). `complete(id, created, updated, unchanged, ignored, derived)` records the final counts, including `derived_cells_ignored`, in the same transaction as the Product commands.
