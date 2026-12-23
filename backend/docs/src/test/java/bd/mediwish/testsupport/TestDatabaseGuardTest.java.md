# `TestDatabaseGuardTest.java`

Source: [`src/test/java/bd/mediwish/testsupport/TestDatabaseGuardTest.java`](../../../../../../../src/test/java/bd/mediwish/testsupport/TestDatabaseGuardTest.java)

## Purpose

Database-free unit test of the `TestDatabase` destructive boundary: the `medi_wish_test`/run-owned schema allow-list; category-specific messages for a wrong database, version or role and for missing or blank roles; `SUPERUSER`, `CREATEDB` and `CREATEROLE` each rejected on its own; and literal `.env` parsing (values containing `=`, comments and malformed lines).

## Verification

Run alone with `./mvnw.cmd -o -Dtest=TestDatabaseGuardTest test` from `backend/`.

## Search extension (Ticket 19)

`requiresTheSearchExtensionInSchemaPublic` accepts `public` and rejects `null` (not installed), a run schema, `PUBLIC` and an empty name with the fixed message.
