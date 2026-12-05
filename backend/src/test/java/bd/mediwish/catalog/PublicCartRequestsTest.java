package bd.mediwish.catalog;

import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

/** Strict parsing of the guest cart quote body (Ticket 23 U-B1 to U-B10), without Spring. */
class PublicCartRequestsTest {
    private static final String ID = "6f0c1f0e-3d0b-4c58-9d3a-0d7a2f6f5a11";
    private final JsonMapper json = JsonMapper.builder().build();

    // U-B1
    @Test
    void acceptsZeroOneAndFiftyLinesInRequestOrder() {
        assertThat(parse("{\"lines\":[]}")).isEmpty();
        assertThat(parse(lines(line(ID, 2)))).containsExactly(new PublicCartRequests.Line(UUID.fromString(ID), 2));

        var ids = ids(PublicCartRequests.MAX_LINES);
        var items = new ArrayList<String>();
        for (int i = 0; i < ids.size(); i++) items.add(line(ids.get(i), i % 99 + 1));
        var parsed = parse(lines(items.toArray(String[]::new)));
        assertThat(parsed).hasSize(50);
        assertThat(parsed).extracting(PublicCartRequests.Line::productId)
                .containsExactlyElementsOf(ids.stream().map(UUID::fromString).toList());
        assertThat(parsed.get(49).quantity()).isEqualTo(50);
        assertThat(PublicCartRequests.MAX_LINES).isEqualTo(50);
        assertThat(PublicCartRequests.MAX_QUANTITY).isEqualTo(99);
    }

    // U-B2
    @Test
    void rejectsFiftyOneLines() {
        var items = ids(PublicCartRequests.MAX_LINES + 1).stream().map(id -> line(id, 1)).toArray(String[]::new);
        assertInvalid(lines(items));
    }

    // U-B3 (V1: every element is checked, not only the body)
    @Test
    void rejectsAClientPriceOrAnyOtherUnknownLineKey() {
        for (String key : new String[]{"price", "unitPrice", "total", "name", "saleUnit"}) {
            assertInvalid(lines(line(ID, 1), "{\"productId\":\"" + UUID.randomUUID() + "\",\"quantity\":1,\""
                    + key + "\":\"0.01\"}"));
        }
    }

    // U-B4
    @Test
    void rejectsAnUnknownTopLevelKeyAndAnEmptyObject() {
        assertInvalid("{\"lines\":[],\"total\":\"0.01\"}");
        assertInvalid("{}");
        for (String body : new String[]{"[]", "\"lines\"", "5", "null", "true"}) assertInvalid(body);
        assertThat(catchThrowableOfType(InvalidCatalogException.class, () -> PublicCartRequests.parse(null)))
                .isNotNull();
    }

    // U-B5
    @Test
    void quantityIsAnIntegralJsonNumberFromOneToNinetyNine() {
        assertThat(parse(lines(line(ID, 1))).getFirst().quantity()).isEqualTo(1);
        assertThat(parse(lines(line(ID, 99))).getFirst().quantity()).isEqualTo(99);
        for (String quantity : new String[]{"0", "100", "-1", "\"2\"", "2.5", "2.0", "99.0", "1e2", "true", "null",
                "4294967297", "2147483648", "99999999999999999999", "[1]", "{}"}) {
            assertInvalid(lines("{\"productId\":\"" + ID + "\",\"quantity\":" + quantity + "}"));
        }
        assertInvalid(lines("{\"productId\":\"" + ID + "\"}"));
    }

    // U-B6
    @Test
    void linesIsARequiredArray() {
        for (String body : new String[]{"{\"lines\":null}", "{\"lines\":{}}", "{\"lines\":\"" + ID + "\"}",
                "{\"lines\":5}", "{\"lines\":true}"}) {
            assertInvalid(body);
        }
    }

    // U-B7 (V1)
    @Test
    void everyLineIsAnObject() {
        for (String item : new String[]{"null", "[]", "[\"" + ID + "\",1]", "5", "\"" + ID + "\"", "true", "{}"}) {
            assertInvalid(lines(item));
            assertInvalid(lines(line(UUID.randomUUID().toString(), 1), item));
        }
    }

    // U-B8
    @Test
    void productIdIsAUuidStringInEitherCase() {
        assertThat(parse(lines(line(ID.toUpperCase(Locale.ROOT), 3))))
                .containsExactly(new PublicCartRequests.Line(UUID.fromString(ID), 3));
        for (String productId : new String[]{"\"not-a-uuid\"", "\"\"", "\"" + ID + "0\"", "\"{" + ID + "}\"",
                "\"" + ID.replace("-", "") + "\"", "null", "5", "true", "[\"" + ID + "\"]", "{}"}) {
            assertInvalid(lines("{\"productId\":" + productId + ",\"quantity\":1}"));
        }
        assertInvalid(lines("{\"quantity\":1}"));
    }

    // U-B9
    @Test
    void rejectsADuplicateProductIdAlsoInAnotherCase() {
        assertInvalid(lines(line(ID, 1), line(ID, 2)));
        assertInvalid(lines(line(ID, 1), line(UUID.randomUUID().toString(), 1), line(ID.toUpperCase(Locale.ROOT), 1)));
    }

    // U-B10
    @Test
    void quantityHasNoDefaultUnlikeTheSearchPage() {
        assertInvalid(lines("{\"productId\":\"" + ID + "\"}"));
        assertInvalid(lines("{\"productId\":\"" + ID + "\",\"quantity\":null}"));
    }

    // Ticket 24 E14: the extracted statics the account cart shares apply the same rules as parse.
    @Test
    void extractedLinesAndQuantityApplyTheQuoteRules() {
        assertThat(PublicCartRequests.lines(json.readTree("[" + line(ID.toUpperCase(Locale.ROOT), 4) + "]")))
                .containsExactly(new PublicCartRequests.Line(UUID.fromString(ID), 4));
        assertThat(PublicCartRequests.lines(json.readTree("[]"))).isEmpty();
        for (String lines : new String[]{"null", "{}", "\"x\"", "[" + line(ID, 1) + "," + line(ID, 2) + "]",
                "[{\"productId\":\"" + ID + "\",\"quantity\":1,\"price\":\"1.00\"}]"}) {
            assertThat(catchThrowableOfType(InvalidCatalogException.class,
                    () -> PublicCartRequests.lines(json.readTree(lines)))).as(lines).isNotNull();
        }
        assertThat(catchThrowableOfType(InvalidCatalogException.class, () -> PublicCartRequests.lines(null)))
                .isNotNull();
        assertThat(PublicCartRequests.quantity(json.readTree("{\"quantity\":99}"))).isEqualTo(99);
        for (String quantity : new String[]{"0", "100", "\"2\"", "2.0", "null"}) {
            assertThat(catchThrowableOfType(InvalidCatalogException.class,
                    () -> PublicCartRequests.quantity(json.readTree("{\"quantity\":" + quantity + "}"))))
                    .as(quantity).isNotNull();
        }
        assertThat(catchThrowableOfType(InvalidCatalogException.class,
                () -> PublicCartRequests.quantity(json.readTree("{}")))).isNotNull();
    }

    @Test
    void failuresNeverCarryTheInput() {
        String secret = "Secretmedicine";
        for (String body : new String[]{lines("{\"productId\":\"" + ID + "\",\"quantity\":1,\"price\":\"" + secret + "\"}"),
                lines("{\"productId\":\"" + ID + "\",\"quantity\":1,\"" + secret + "\":1}"),
                lines("{\"productId\":\"" + secret + "\",\"quantity\":1}"),
                lines("{\"productId\":\"" + ID + "\",\"quantity\":\"" + secret + "\"}"),
                "{\"" + secret + "\":[]}"}) {
            var error = catchThrowableOfType(InvalidCatalogException.class, () -> parse(body));
            assertThat(error).as(body).isNotNull();
            assertThat(String.valueOf(error.getMessage())).doesNotContainIgnoringCase(secret);
            assertThat(error.field()).doesNotContainIgnoringCase(secret);
        }
    }

    private List<PublicCartRequests.Line> parse(String body) {
        return PublicCartRequests.parse(json.readTree(body));
    }

    private void assertInvalid(String body) {
        assertThat(catchThrowableOfType(InvalidCatalogException.class, () -> parse(body))).as(body).isNotNull();
    }

    private static String line(String productId, int quantity) {
        return "{\"productId\":\"" + productId + "\",\"quantity\":" + quantity + "}";
    }

    private static String lines(String... items) {
        return "{\"lines\":[" + String.join(",", items) + "]}";
    }

    private static List<String> ids(int count) {
        var ids = new ArrayList<String>();
        for (int i = 0; i < count; i++) ids.add(UUID.randomUUID().toString());
        return ids;
    }
}
