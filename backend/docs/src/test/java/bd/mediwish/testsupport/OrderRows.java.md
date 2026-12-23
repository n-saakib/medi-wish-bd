# `OrderRows.java`

Source: [`src/test/java/bd/mediwish/testsupport/OrderRows.java`](../../../../../../../src/test/java/bd/mediwish/testsupport/OrderRows.java)

## Purpose

SQL rows for Users and Orders. A row is a map from column to SQL literal; `with` copies one with fresh unique values, so a refused row has one fault. Each builder names only the columns of the change set that created its table, so it also works at every step of an upgrade and shows that an older build's insert is still accepted. `orderIn` moves an Order by SQL into a status with the status changes and assignment a real Order would have.

## Verification

Used by the migration integration tests.
