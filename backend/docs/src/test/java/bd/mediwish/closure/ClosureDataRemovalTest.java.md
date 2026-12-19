# `ClosureDataRemovalTest.java`

Source: [`src/test/java/bd/mediwish/closure/ClosureDataRemovalTest.java`](../../../../../../../src/test/java/bd/mediwish/closure/ClosureDataRemovalTest.java)

Mockito tests of `ClosureDataRemoval.deleteFor(userId)` over a mocked `EntityManager` (Ticket 47 U-B3): exactly four constant native statements, `DELETE FROM <table> WHERE user_id = :userId`, in the order `saved_address_changes`, `saved_addresses`, `cart_lines`, `cart_merges`, each bound to the one user id and nothing else; no statement joins another table or carries a second statement; a failing statement propagates and the later ones do not run; a repeat issues the same four again (the statements are idempotent, so no row count is read). 4 tests.
