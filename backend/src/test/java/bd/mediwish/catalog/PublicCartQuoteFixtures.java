package bd.mediwish.catalog;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

/**
 * Builds {@link PublicCartQuote} values for unit tests outside {@code catalog} (Ticket 24 account cart), whose
 * component records stay package-private. Synthetic catalog text only.
 */
public final class PublicCartQuoteFixtures {
    private PublicCartQuoteFixtures() {}

    /** An empty quote: no line, zero sums. */
    public static PublicCartQuote empty(LocalDate pricedOn) {
        return new PublicCartQuote(List.of(), PublicCartViews.summary(List.of()), pricedOn);
    }

    /**
     * The plan 24 section 4.2 example: {@code available} × 3 at 30.00 with a 10 % Product Discount (27.00 each), then
     * {@code unavailable} × 1 with explicit nulls.
     */
    public static PublicCartQuote sample(UUID available, UUID unavailable, LocalDate pricedOn) {
        var price = new PublicPriceView("30.00", "32.00", "27.00", "3.00",
                new PublicDiscount(DiscountTargetType.PRODUCT, DiscountKind.PERCENTAGE, "10"));
        var lines = List.of(
                new PublicCartLine(available, 3, PublicCartLine.Status.AVAILABLE,
                        new PublicCartProduct("Cetrizol 10", "Cetirizine", "Strip of 10 tablets", null), price,
                        "81.00", "9.00"),
                new PublicCartLine(unavailable, 1, PublicCartLine.Status.UNAVAILABLE, null, null, null, null));
        return new PublicCartQuote(lines, PublicCartViews.summary(lines), pricedOn);
    }
}
