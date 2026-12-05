# `DiscountViews.java`

Bounded staff Discount page/count/item and applied-discount projections. Money values are decimal strings; Category items expose Product count, Product items omit that count, and editor data is a username-only projection.

`AppliedDiscount.of(EffectivePrice, Product)` maps a Product's effective price to its applied Discount for the staff Product list and detail (`ProductService`). Its value formatting, `AppliedDiscount.value(EffectivePrice)`, is shared with the catalog export's derived columns (`CatalogExportRows.derived`), so list, detail and export show the same values. It returns null when the Product is unpriced or no Discount applies. The target name is the Product name for a Product Discount and the Category name for a Category Discount; a percentage value has no trailing zeros (`10`), a flat value is money (`5.00`), and the saving is its plain decimal string.
