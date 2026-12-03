package bd.mediwish.catalog;

import tools.jackson.databind.JsonNode;

import java.util.Locale;
import java.util.Set;
import java.util.UUID;

/** Strict parsing of the public search request; every failure is an InvalidCatalogException (400, no echo). */
final class PublicSearchRequests {
    static final int MIN_QUERY = 2;
    static final int MAX_QUERY = 100;
    static final int MAX_PAGE = 9;
    /** Shorter queries have too few trigrams to typo-match without noise. */
    static final int FUZZY_MIN = 4;
    static final int DESCRIPTION_MIN = 3;
    /** {@code word_similarity} cut-off; separates the typo and negative fixtures of {@code PublicSearchRelevanceIT}. */
    static final double SIMILARITY_THRESHOLD = 0.45;

    private PublicSearchRequests() {}

    enum Sort { BEST_MATCH, PRICE_ASC, PRICE_DESC }

    /** Current-price buckets as inclusive two-decimal bounds; {@code null} means unbounded. */
    enum PriceBucket {
        ANY(null, null), UNDER_100(null, "99.99"), FROM_100_TO_500("100.00", "500.00"), OVER_500("500.01", null);

        final String min;
        final String max;

        PriceBucket(String min, String max) {
            this.min = min;
            this.max = max;
        }
    }

    /** A normalized query with its filters; {@code q} is matched as one string. */
    record Search(String q, UUID categoryId, PriceBucket price, Sort sort, int page) {
        String prefix() { return escapeLike(q) + "%"; }
        String contains() { return "%" + escapeLike(q) + "%"; }
        boolean fuzzy() { return q.length() >= FUZZY_MIN; }
        boolean searchDescription() { return q.length() >= DESCRIPTION_MIN; }
    }

    static Search parse(JsonNode body) {
        CatalogRequests.object(body, Set.of("q", "categoryId", "price", "sort", "page"));
        String q = normalize(CatalogRequests.string(body, "q", true));
        String category = CatalogRequests.string(body, "categoryId", false);
        UUID categoryId = category == null ? null : CatalogRequests.uuid(category);
        PriceBucket price = constant(body, "price", PriceBucket.class, PriceBucket.ANY);
        Sort sort = constant(body, "sort", Sort.class, Sort.BEST_MATCH);
        return new Search(q, categoryId, price, sort, page(body));
    }

    /** Rejects control characters, collapses whitespace, lower-cases with {@link Locale#ROOT} and checks the length. */
    static String normalize(String raw) {
        for (int index = 0; index < raw.length(); index++) {
            if (raw.charAt(index) < 0x20) throw new InvalidCatalogException("q");
        }
        String q = raw.replaceAll("[\\s\\p{Z}]+", " ").strip().toLowerCase(Locale.ROOT);
        if (q.length() < MIN_QUERY || q.length() > MAX_QUERY) throw new InvalidCatalogException("q");
        return q;
    }

    /** Escapes the backslash first, then the LIKE wildcards, for {@code escape '\'}. */
    static String escapeLike(String q) {
        return q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_");
    }

    private static <E extends Enum<E>> E constant(JsonNode body, String name, Class<E> type, E fallback) {
        String raw = CatalogRequests.string(body, name, false);
        if (raw == null) return fallback;
        try { return Enum.valueOf(type, raw); }
        catch (IllegalArgumentException exception) { throw new InvalidCatalogException(name); }
    }

    private static int page(JsonNode body) {
        JsonNode value = body.get("page");
        if (value == null || value.isNull()) return 0;
        if (!value.isIntegralNumber() || !value.canConvertToInt()
                || value.intValue() < 0 || value.intValue() > MAX_PAGE) {
            throw new InvalidCatalogException("page");
        }
        return value.intValue();
    }
}
