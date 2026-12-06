# `CatalogItemRef.java`

Source: [`src/main/java/bd/mediwish/order/CatalogItemRef.java`](../../../../../../../src/main/java/bd/mediwish/order/CatalogItemRef.java)

Record `(type, id)`: which catalog item an Order line snapshot came from (Ticket 25). `product(UUID)` builds a `PRODUCT` reference. Stored as `order_lines.item_type` and `item_id`; there is no foreign key to `products`, because the line is evidence that must outlive catalog edits.
