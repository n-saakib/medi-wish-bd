package bd.mediwish.catalog;

import tools.jackson.databind.json.JsonMapper;

import java.net.http.HttpResponse;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static bd.mediwish.catalog.DiscountTestApi.id;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DiscountTestApi.successful;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 19 test fixture: the public search request helpers and the about-500-Product relevance catalog (I1).
 *
 * <p>Test code only. Every helper reaches the server through the real HTTP API; only the filler rows of
 * {@link #seedCatalog} are inserted by one SQL statement, as {@code AdminProfilePerformanceIT} seeds its Users.
 * The probe rows are synthetic catalog data: they state no price, stock or regulatory fact.
 */
final class SearchCatalogFixture {
    static final String ROUTE = "/api/products/search";
    static final int PAGE_SIZE = 24;
    static final Set<String> SEARCH_PAGE_KEYS = Set.of("items", "page", "size", "totalItems");
    /** Letters of {@link #word()}: never q, x or z, so a short query built from those letters matches nothing. */
    static final String WORD_LETTERS = "abcdefghijklmnoprstuvwy";
    /** Letters of every filler word: no a, c, e or w, so no filler field contains a probe word or relevance query. */
    static final String FILLER_LETTERS = "ghijklmnopqrstuv";
    static final int CATALOG_SIZE = 500;
    static final int FILLER_COUNT = 488;
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final SecureRandom RANDOM = new SecureRandom();

    private SearchCatalogFixture() {}

    /** One named relevance row; {@code genericName} and {@code dosageForm} are null only for Equipment. */
    record Probe(String key, String kind, String name, String brandName, String genericName, String manufacturer,
            String dosageForm, String sellingPrice) {}

    static final List<Probe> PROBES = List.of(
            medicine("NAPA", "Napa", "Napa", "Paracetamol", "Beximco Pharma", "12.00"),
            medicine("NAPA_EXTEND", "Napa Extend 665", "Napa", "Paracetamol", "Beximco Pharma", "24.00"),
            medicine("NAPA_EXTRA", "Napa Extra", "Napa", "Paracetamol + Caffeine", "Beximco Pharma", "25.00"),
            medicine("ACE", "Ace 500", "Ace", "Paracetamol", "Square Pharma", "12.00"),
            medicine("ACE_PLUS", "Ace Plus", "Ace", "Paracetamol + Caffeine", "Square Pharma", "25.00"),
            medicine("SECLO", "Seclo 20", "Seclo", "Omeprazole", "Square Pharma", "60.00"),
            medicine("LOSECTIL", "Losectil 20", "Losectil", "Omeprazole", "Eskayef", "60.00"),
            medicine("MAXPRO", "Maxpro 20", "Maxpro", "Esomeprazole", "Renata", "90.00"),
            medicine("MONAS", "Monas 10", "Monas", "Montelukast", "Acme", "150.00"),
            medicine("ZIMAX", "Zimax 500", "Zimax", "Azithromycin", "Square Pharma", "360.00"),
            medicine("FEXO", "Fexo 120", "Fexo", "Fexofenadine", "Square Pharma", "100.00"),
            new Probe("THERMO", "EQUIPMENT", "Digital Thermometer", "Omron", null, "Omron Healthcare", null,
                    "450.00"));

    private static Probe medicine(String key, String name, String brand, String generic, String manufacturer,
            String sellingPrice) {
        return new Probe(key, "MEDICINE", name, brand, generic, manufacturer, "Tablet", sellingPrice);
    }

    /**
     * The 488 filler Products: section 6.4 of the e2e test plan without the schema prefix. Parameters are the
     * category id, then the same mark three times. Filler words use only {@link #FILLER_LETTERS}.
     */
    static final String FILLER_SQL = """
            INSERT INTO products (id, kind, name, brand_name, generic_name, manufacturer, dosage_form, sale_unit,
                description, category_id, selling_price, active, created_at, updated_at)
            SELECT gen_random_uuid(), 'MEDICINE', initcap(w.a) || ' ' || (50 * (1 + n % 10)), initcap(w.a), w.b,
                   initcap(w.c) || ' Pharma', 'Tablet', 'Strip of 10 tablets', NULL, ?, 20 + n, true, now(), now()
            FROM generate_series(1, 488) AS s(n)
            CROSS JOIN LATERAL (SELECT
                translate(substr(md5(? || 'a' || n), 1, 10), '0123456789abcdef', 'ghijklmnopqrstuv') AS a,
                translate(substr(md5(? || 'b' || n), 1, 10), '0123456789abcdef', 'ghijklmnopqrstuv') AS b,
                translate(substr(md5(? || 'c' || n), 1, 10), '0123456789abcdef', 'ghijklmnopqrstuv') AS c) w
            """;

    /** The seeded relevance catalog: its category and each probe's staff JSON by probe key. */
    record Catalog(Map<String, Object> category, Map<String, Map<String, Object>> probes) {
        UUID categoryId() { return id(category); }
        Object probeId(String key) { return probes.get(key).get("id"); }
        Set<Object> probeIds() {
            Set<Object> ids = new HashSet<>();
            probes.values().forEach(probe -> ids.add(probe.get("id")));
            return ids;
        }
    }

    // ---- Requests ----

    /** One anonymous search; a String body is sent exactly as written. Every response is JSON without a cookie. */
    static HttpResponse<String> post(DiscountTestApi api, Object body) throws Exception {
        return PublicCatalogIT.checked(api.send("POST", ROUTE, null, body));
    }

    /** One search with explicit headers (for example {@code Authorization: Bearer invalid} or {@code Origin}). */
    static HttpResponse<String> post(DiscountTestApi api, Object body, Map<String, String> headers) throws Exception {
        var all = new HashMap<>(headers);
        all.putIfAbsent("Content-Type", "application/json");
        String encoded = body instanceof String raw ? raw : JSON.writeValueAsString(body);
        return PublicCatalogIT.checked(api.application().send("POST", ROUTE, all, encoded));
    }

    /** A {@code 200} search page with exactly the contract keys, cards and the page number that was sent. */
    static Map<String, Object> search(DiscountTestApi api, Map<String, ?> body) throws Exception {
        return assertSearchPage(successful(post(api, body), 200), body);
    }

    static Map<String, Object> assertSearchPage(Map<String, Object> page, Map<String, ?> body) {
        assertThat(page.keySet()).containsExactlyInAnyOrderElementsOf(SEARCH_PAGE_KEYS);
        Object sentPage = body.get("page");
        assertThat(page).containsEntry("size", PAGE_SIZE).containsEntry("page", sentPage == null ? 0 : sentPage);
        assertThat(page.get("totalItems")).isInstanceOf(Integer.class);
        assertThat((Integer) page.get("totalItems")).isNotNegative();
        var cards = items(page, "items");
        assertThat(cards).hasSizeLessThanOrEqualTo(PAGE_SIZE);
        cards.forEach(PublicCatalogIT::assertCardShape);
        assertThat(ids(page)).doesNotHaveDuplicates();
        return page;
    }

    static List<Object> names(Map<String, Object> page) {
        return items(page, "items").stream().map(card -> card.get("name")).toList();
    }

    static List<Object> ids(Map<String, Object> page) {
        return items(page, "items").stream().map(card -> card.get("id")).toList();
    }

    static int total(Map<String, Object> page) { return (Integer) page.get("totalItems"); }

    /** A search body holding only {@code q} plus the given fields; {@code null} values are sent as JSON null. */
    static Map<String, Object> body(String q, Object... fields) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("q", q);
        for (int i = 0; i < fields.length; i += 2) body.put((String) fields[i], fields[i + 1]);
        return body;
    }

    // ---- Words ----

    /** Ten random letters from {@link #WORD_LETTERS}: unique to one case. */
    static String word() {
        var letters = new StringBuilder(10);
        for (int i = 0; i < 10; i++) letters.append(WORD_LETTERS.charAt(RANDOM.nextInt(WORD_LETTERS.length())));
        return letters.toString();
    }

    /** {@code text} with its 5th letter replaced by {@code x}; one wrong letter in ten keeps 8 of 11 trigrams. */
    static String typo(String text) {
        return text.substring(0, 4) + "x" + text.substring(5);
    }

    // ---- Relevance catalog (I1) ----

    /** One category, the 12 probes through the staff API and 488 filler rows by SQL: 500 listed Products. */
    static Catalog seedCatalog(DiscountTestApi api, CatalogTestApi.Actor admin) throws Exception {
        var category = PublicCatalogIT.category(api, admin, "Relevance " + PublicCatalogIT.token());
        Map<String, Map<String, Object>> probes = new LinkedHashMap<>();
        for (var probe : PROBES) {
            probes.put(probe.key(), PublicCatalogIT.listed(api, admin, probe.kind(), id(category), fields(probe),
                    probe.sellingPrice()));
        }
        String mark = word();
        assertThat(api.database().update(FILLER_SQL, id(category), mark, mark, mark)).isEqualTo(FILLER_COUNT);
        assertThat(api.database().single("SELECT count(*) FROM products WHERE category_id = ? AND active",
                Long.class, id(category))).isEqualTo(CATALOG_SIZE);
        return new Catalog(category, probes);
    }

    /** The staff catalog fields of one probe over the synthetic draft defaults (no description). */
    static Map<String, Object> fields(Probe probe) {
        Map<String, Object> fields = new HashMap<>();
        fields.put("name", probe.name());
        fields.put("brandName", probe.brandName());
        fields.put("genericName", probe.genericName());
        fields.put("manufacturer", probe.manufacturer());
        fields.put("dosageForm", probe.dosageForm());
        fields.put("saleUnit", probe.kind().equals("MEDICINE") ? "Strip of 10 tablets" : "1 piece");
        fields.put("description", null);
        return fields;
    }

    /** Alphabetic words of at least three letters in the probe's searched fields, lower-cased. */
    static List<String> probeWords(Probe probe) {
        List<String> words = new ArrayList<>();
        for (String field : new String[] {probe.name(), probe.brandName(), probe.genericName(), probe.manufacturer()}) {
            if (field == null) continue;
            for (String word : field.toLowerCase(java.util.Locale.ROOT).split("[^a-z]+")) {
                if (word.length() >= 3) words.add(word);
            }
        }
        return words;
    }
}
