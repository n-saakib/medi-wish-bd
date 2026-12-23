# `ProductRulesTest.java`

Source: [`src/test/java/bd/mediwish/catalog/ProductRulesTest.java`](../../../../../../../src/test/java/bd/mediwish/catalog/ProductRulesTest.java)

The pure catalog, permission and pricing rules (Ticket 14): normalization, every text field at its limit and one beyond, required Medicine fields and flags, Equipment without medicine attributes, control characters (only the description keeps line breaks, and normalizing an edit keeps a forbidden control), the whole role and area matrix, activation without a price, price above MRP, the fields a create retry compares one at a time, and the separate history types of one edit and of its reverse (deactivation).
