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
 */
final class PublicCartRequests {
    static final int MAX_LINES = 50;
    static final int MAX_QUANTITY = 99;
    private static final Set<String> LINE_KEYS = Set.of("productId", "quantity");

    private PublicCartRequests() {}

    /** One requested line: a Product id and a whole number of its Sale Units. */
    record Line(UUID productId, int quantity) {}

    static List<Line> parse(JsonNode body) {
        CatalogRequests.object(body, Set.of("lines"));
        JsonNode lines = body.get("lines");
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

    /** Required and non-null (unlike the search page, which defaults), an integral JSON number from 1 to 99. */
    private static int quantity(JsonNode line) {
        JsonNode value = line.get("quantity");
        if (value == null || !value.isIntegralNumber() || !value.canConvertToInt()
                || value.intValue() < 1 || value.intValue() > MAX_QUANTITY) {
            throw new InvalidCatalogException("quantity");
        }
        return value.intValue();
    }
}
