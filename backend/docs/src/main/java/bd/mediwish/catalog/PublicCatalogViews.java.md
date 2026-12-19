# `PublicCatalogViews.java`

Defines the package-private immutable response records for listable categories, category pages, cards, `PublicCatalogImage`, prices and Product details. The catalog-specific image name keeps this public metadata projection separate from the existing product-image storage response record. The projections omit staff state and audit data. `price(EffectivePrice)` is the shared mapping for the public catalog and the existing Ticket 16 price route: money and savings keep two decimal places, percentages drop insignificant zeros, flat discount amounts retain two places, and absent MRP or Discount values remain null.

`PublicDiscountedProducts` (Ticket 18) is the homepage offers body `{"items":[...]}`: an immutable copy of 0 to 5 unchanged `PublicProductCard` values in display order, with no paging or count fields.

Ticket 20 adds `CatalogVersionView(generation, version, businessDate)`, all strings, and `version(CatalogVersion.Current)`, which writes the UUID in lower case, the version as a decimal string and the date as ISO `YYYY-MM-DD`.

`PublicMostSoldProducts` (Ticket 49) is the homepage Most Sold body `{"items":[...]}`: an immutable copy of 0 to 10 unchanged `PublicProductCard` values in rank order, with no units.
