package bd.mediwish.catalog;

import tools.jackson.databind.JsonNode;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;

/**
 * Strict parsing of the guest cart quote body {@code {"lines":[{"productId","quantity"}]}}; every failure is an
 * InvalidCatalogException (400, no echo). A client price or any other key is refused: prices come only from the server.
 * {@link #lines} and {@link #quantity} are public so the account cart (Ticket 24) applies exactly the same line rules.
 */
public final class PublicCartRequests {
    public static final int MAX_LINES = 50;
    public static final int MAX_QUANTITY = 99;
    private static final Set<String> LINE_KEYS = Set.of("productId", "quantity");

    private PublicCartRequests() {}

    /** One requested line: a Product id and a whole number of its Sale Units. */
    public record Line(UUID productId, int quantity) {}

    static List<Line> parse(JsonNode body) {
        CatalogRequests.object(body, Set.of("lines"));
        return lines(body.get("lines"));
    }

    /**
     * A required array of at most {@link #MAX_LINES} line objects with only {@code productId} (a UUID string in either
     * case) and {@code quantity}, no Product twice; the result keeps request order.
     */
    public static List<Line> lines(JsonNode lines) {
        if (lines == null || !lines.isArray() || lines.size() > MAX_LINES) throw new InvalidCatalogException("lines");
        var parsed = new ArrayList<Line>(lines.size());
        for (JsonNode line : lines) {
            CatalogRequests.object(line, LINE_KEYS);
            parsed.add(new Line(CatalogRequests.uuid(CatalogRequests.string(line, "productId", true)), quantity(line)));
        }
        var ids = new HashSet<UUID>();
        for (Line line : parsed) {
            if (!ids.add(line.productId())) throw new InvalidCatalogException("productId");
        }
        return List.copyOf(parsed);
    }

    /**
     * The {@code quantity} of an object node: required and non-null (unlike the search page, which defaults), an
     * integral JSON number from 1 to 99.
     */
    public static int quantity(JsonNode holder) {
        JsonNode value = holder.get("quantity");
        if (value == null || !value.isIntegralNumber() || !value.canConvertToInt()
                || value.intValue() < 1 || value.intValue() > MAX_QUANTITY) {
            throw new InvalidCatalogException("quantity");
        }
        return value.intValue();
    }
}
