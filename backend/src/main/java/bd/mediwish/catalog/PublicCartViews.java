package bd.mediwish.catalog;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

/**
 * The guest cart quote projection. Line and summary money is exact {@code BigDecimal} sent as 2-decimal strings; totals
 * may exceed the 7-digit {@link Money} limit, so they are never wrapped in it.
 */
final class PublicCartViews {
    private PublicCartViews() {}

    /** An AVAILABLE line: the card without its id, its price view, and money from the per-unit EffectivePrice. */
    static PublicCartLine line(PublicCartRequests.Line line, PublicProductCard card, EffectivePrice price) {
        BigDecimal quantity = BigDecimal.valueOf(line.quantity());
        return new PublicCartLine(line.productId(), line.quantity(), PublicCartLine.Status.AVAILABLE,
                new PublicCartProduct(card.name(), card.genericName(), card.saleUnit(), card.image()), card.price(),
                money(price.price().value().multiply(quantity)), money(price.saving().multiply(quantity)));
    }

    /** An unknown, inactive or unpriced Product: indistinguishable, with explicit nulls. */
    static PublicCartLine unavailable(PublicCartRequests.Line line) {
        return new PublicCartLine(line.productId(), line.quantity(), PublicCartLine.Status.UNAVAILABLE, null, null,
                null, null);
    }

    /** Sums over AVAILABLE lines only; {@code "0.00"} when there is none. */
    static PublicCartSummary summary(List<PublicCartLine> lines) {
        BigDecimal items = BigDecimal.ZERO;
        BigDecimal saving = BigDecimal.ZERO;
        int available = 0;
        for (PublicCartLine line : lines) {
            if (line.status() != PublicCartLine.Status.AVAILABLE) continue;
            available++;
            items = items.add(new BigDecimal(line.lineTotal()));
            saving = saving.add(new BigDecimal(line.lineSaving()));
        }
        return new PublicCartSummary(money(items), money(saving), available, lines.size() - available);
    }

    static String money(BigDecimal value) {
        return value.setScale(2, RoundingMode.UNNECESSARY).toPlainString();
    }
}

/** Lines in request order; {@code pricedOn} is the Asia/Dhaka date every price was computed for. */
record PublicCartQuote(List<PublicCartLine> lines, PublicCartSummary summary, LocalDate pricedOn) {
    PublicCartQuote { lines = List.copyOf(lines); }
}

/** {@code product}, {@code price}, {@code lineTotal} and {@code lineSaving} are {@code null} on an UNAVAILABLE line. */
record PublicCartLine(UUID productId, int quantity, Status status, PublicCartProduct product, PublicPriceView price,
        String lineTotal, String lineSaving) {
    enum Status { AVAILABLE, UNAVAILABLE }
}

/** The public card fields a cart line shows; the id is already the line's {@code productId}. */
record PublicCartProduct(String name, String genericName, String saleUnit, PublicCatalogImage image) {}

record PublicCartSummary(String items, String saving, int availableLines, int unavailableLines) {}
