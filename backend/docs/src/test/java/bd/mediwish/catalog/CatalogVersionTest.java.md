# `CatalogVersionTest.java`

Source: [`src/test/java/bd/mediwish/catalog/CatalogVersionTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CatalogVersionTest.java)

`CatalogVersion` with Spring's real synchronization bookkeeping over no resource. One transaction flushes and then bumps once however often it marks; marking outside a transaction, without synchronization or in a read-only one is a programming error that touches nothing; 0 or 2 updated rows or a failed flush fail the commit; a rollback never bumps. `current()` reads the row on every call, dates it in Asia/Dhaka and turns a missing row or failed read into a `DataAccessException`.
