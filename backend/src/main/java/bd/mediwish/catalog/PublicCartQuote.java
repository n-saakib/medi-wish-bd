package bd.mediwish.catalog;

import java.time.LocalDate;
import java.util.List;

/**
 * Lines in request order; {@code pricedOn} is the Asia/Dhaka date every price was computed for. Public so the account
 * cart (Ticket 24) can return the same quote object; its component records stay package-private.
 */
public record PublicCartQuote(List<PublicCartLine> lines, PublicCartSummary summary, LocalDate pricedOn) {
    public PublicCartQuote { lines = List.copyOf(lines); }
}
