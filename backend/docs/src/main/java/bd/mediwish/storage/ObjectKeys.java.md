# ObjectKeys.java

Source: [`src/main/java/bd/mediwish/storage/ObjectKeys.java`](../../../../../../../src/main/java/bd/mediwish/storage/ObjectKeys.java)

The one key shape both adapters accept, `products/<uuid>/<uuid>.(jpg|png)` in lowercase. `check` throws `IllegalArgumentException("Invalid object key")` for anything else, including null, before any file or request is touched. Package-private; moved out of `LocalObjectStorage` in Ticket 79 so that the adapters cannot differ.
