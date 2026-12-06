# `CatalogItemType.java`

Source: [`src/main/java/bd/mediwish/order/CatalogItemType.java`](../../../../../../../src/main/java/bd/mediwish/order/CatalogItemType.java)

The kind of catalog item an Order line refers to (Ticket 25). Only `PRODUCT` exists; it is stored in `order_lines.item_type`, whose CHECK allows the same single value. A later item kind is added here and to that CHECK together.
