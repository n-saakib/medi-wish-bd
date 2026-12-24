# `CatalogImportServiceTest.java`

Source: [`src/test/java/bd/mediwish/catalog/CatalogImportServiceTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CatalogImportServiceTest.java)

Preview and apply with mocked persistence and commands.

- Preview takes no lock and runs no command. Apply locks update rows in id order, then updates, then creates in file order, records the import and passes each returned version to the next command.
- A problem row marks rollback and runs nothing; a replay, another file under the same id, an already imported creating file, a wrong file type and a missing permission run nothing. At most 100 problems are listed.
- U-I10 and U-I11: edited derived cells are counted against the prices before the import.
