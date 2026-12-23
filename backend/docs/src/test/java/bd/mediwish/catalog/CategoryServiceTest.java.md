# `CategoryServiceTest.java`

Source: [`src/test/java/bd/mediwish/catalog/CategoryServiceTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/CategoryServiceTest.java)

`CategoryService` with a mocked repository. Page offsets are accepted up to what the database can address. A repeated UUID returns the stored Category, other content is an ID conflict, a Customer can neither create nor update, an identical update skips the version check and a changed one at an old version is stale. Control characters cannot disappear through trimming or no-op detection, and a name has 1 to 80 characters on create and rename. Only a create and a written update mark the catalog changed.
