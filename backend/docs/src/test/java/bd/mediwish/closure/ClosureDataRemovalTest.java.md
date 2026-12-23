# `ClosureDataRemovalTest.java`

Source: [`src/test/java/bd/mediwish/closure/ClosureDataRemovalTest.java`](../../../../../../../src/test/java/bd/mediwish/closure/ClosureDataRemovalTest.java)

Mockito tests of `ClosureDataRemoval.deleteFor` (Ticket 47 U-B3): exactly the four constant `DELETE FROM <table> WHERE user_id = :userId` statements, in the order `saved_address_changes`, `saved_addresses`, `cart_lines`, `cart_merges`, each bound to the one user id and nothing else. A failing statement propagates and the later ones do not run.
