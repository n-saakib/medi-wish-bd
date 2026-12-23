# `Migrations.java`

Source: [`src/test/java/bd/mediwish/testsupport/Migrations.java`](../../../../../../../src/test/java/bd/mediwish/testsupport/Migrations.java)

## Purpose

Applies the product changelog to a `TestDatabase` schema: `applyAll`, `applyBefore(id)` and `applyThrough(id)`, which fail on an unknown id. `fileIds` and `appliedIds` give the order in the file and in the schema. `snapshot` reads columns, indexes, constraints, functions and every row; `schemaObjects` is the same without rows and with the schema name replaced, so two schemas compare. `columns` with `rows` reads the same columns again after a later change set. `refused` records a soft failure unless a statement is refused with the expected SQLSTATE and constraint name; the name may be left out only for 22001, 22003, 22P02 and 23001.

## Verification

Used by the migration integration tests.
