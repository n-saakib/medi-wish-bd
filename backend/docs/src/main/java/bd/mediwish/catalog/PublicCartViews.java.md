# `PublicCartViews.java`

Source: [`src/main/java/bd/mediwish/catalog/PublicCartViews.java`](../../../../../../../src/main/java/bd/mediwish/catalog/PublicCartViews.java)

The guest cart quote projection (Ticket 23, plan E11 and section 4.2).

- `PublicCartQuote(lines, summary, pricedOn)`: lines in request order; `pricedOn` is the Asia/Dhaka date every price was computed for.
- `PublicCartLine(productId, quantity, status, product, price, lineTotal, lineSaving)` with `Status` `AVAILABLE` or `UNAVAILABLE`. `productId` is a `UUID`, so it is always written in canonical lower case. An UNAVAILABLE line carries explicit `null` for `product`, `price`, `lineTotal` and `lineSaving` (the application mapper writes nulls).
- `PublicCartProduct(name, genericName, saleUnit, image)`: the card fields a line shows, without the card's `id`.
- `PublicCartSummary(items, saving, availableLines, unavailableLines)`.
- `line(Line, PublicProductCard, EffectivePrice)`: maps the card (its `PublicPriceView` unchanged) and computes `lineTotal = price x quantity` and `lineSaving = saving x quantity` from the `EffectivePrice`, never from the card's strings. The per-unit saving is the one `PriceCalculator` already rounded HALF_UP, so a saving is never recomputed on a line total (3 x 3.33 = 9.99, not 10.00). Always `lineTotal + lineSaving = sellingPrice x quantity`.
- `unavailable(Line)`: the explicit-null line.
- `summary(lines)`: sums AVAILABLE lines only; `"0.00"` when there is none.
- `money(BigDecimal)`: scale 2, `toPlainString`.

Totals may exceed the 7-digit `Money` limit (up to 50 x 99 x 9,999,999.99 = 49,499,999,950.50), so they stay plain `BigDecimal` strings and are never wrapped in `Money`.

Verification: `PublicCartViewsTest` (U-B11 to U-B15 and the views half of U-B22, 7 tests).

## Ticket 24 change (E14)

The `PublicCartQuote` record moved to its own public file [`PublicCartQuote.java`](PublicCartQuote.java.md) so the account cart in `bd.mediwish.cart` can return it; its JSON is unchanged. The component records stay package-private here.
