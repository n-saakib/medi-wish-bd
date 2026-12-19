package bd.mediwish.catalog;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

/**
 * Ticket 49 C2: response of {@code GET /api/staff/most-sold}. Record order is the JSON key order; {@code null} is
 * serialized, never omitted. The window dates are the inclusive Asia/Dhaka dates of the Order placed window.
 */
final class MostSoldViews {
    private MostSoldViews() {}

    record Staff(Instant calculatedAt, LocalDate windowStart, LocalDate windowEnd, List<Item> items) {
        Staff { items = List.copyOf(items); }
    }

    record Item(UUID productId, String name, String saleUnit, long units) {}
}
