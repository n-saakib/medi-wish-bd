package bd.mediwish.catalog;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.util.ArrayList;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

/** Strict parsing of the public search body: normalization, caps, defaults and LIKE escaping, without Spring. */
class PublicSearchRequestsTest {
    private static final String ID = "6f0c1f0e-3d0b-4c58-9d3a-0d7a2f6f5a11";
    private final JsonMapper json = JsonMapper.builder().build();

    @Test
    void normalizationTrimsCollapsesWhitespaceAndLowerCases() {
        assertThat(PublicSearchRequests.normalize("  napa  ")).isEqualTo("napa");
        assertThat(PublicSearchRequests.normalize("Napa    Extra\u00a0\u00a0 Plus")).isEqualTo("napa extra plus");
        assertThat(PublicSearchRequests.normalize("NAPA Extra")).isEqualTo("napa extra");
        assertThat(PublicSearchRequests.normalize("\u00a0napa\u00a0")).isEqualTo("napa");
        // Ticket 65 U-B8: search text is not a typed numeric field, so Bengali digits are not mapped
        assertThat(PublicSearchRequests.normalize("Napa \u09EB\u09E6\u09E6")).isEqualTo("napa \u09EB\u09E6\u09E6");
        assertThat(parse("{\"q\":\"Napa \u09EB\u09E6\u09E6\"}").q()).isEqualTo("napa \u09EB\u09E6\u09E6");
    }

    @Test
    void lowerCasingDoesNotDependOnTheJvmLocale() {
        Locale original = Locale.getDefault();
        try {
            Locale.setDefault(Locale.forLanguageTag("tr-TR"));
            assertThat(PublicSearchRequests.normalize("NIMO")).isEqualTo("nimo");
            assertThat(PublicSearchRequests.normalize("\u0130lac")).isEqualTo("\u0130lac".toLowerCase(Locale.ROOT));
        } finally {
            Locale.setDefault(original);
        }
    }

    @Test
    void aSearchTextHas2To100CharactersAfterNormalizationAndNoControls() {
        assertInvalid(() -> PublicSearchRequests.normalize("n"));
        assertThat(PublicSearchRequests.normalize("na")).isEqualTo("na");
        assertThat(PublicSearchRequests.normalize("a".repeat(100))).hasSize(100);
        assertInvalid(() -> PublicSearchRequests.normalize("a".repeat(101)));
        String padded = " ".repeat(150) + "Na" + " ".repeat(150);
        assertThat(PublicSearchRequests.normalize(padded)).isEqualTo("na");
        assertInvalid(() -> PublicSearchRequests.normalize("     "));
        assertInvalid(() -> PublicSearchRequests.normalize(""));
        assertInvalid(() -> PublicSearchRequests.normalize(" n "));
        Map.of("tab", "na\tpa", "line feed", "na\npa", "NUL", "na\u0000pa", "trailing CR", "napa\r",
                        "leading U+001F", "\u001fnapa")
                .forEach((row, text) -> assertInvalid(row, () -> PublicSearchRequests.normalize(text)));
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("bodiesOutsideTheContract")
    void aBodyOutsideTheContractIsRefused(String label, String body) {
        assertThat(catchThrowableOfType(InvalidCatalogException.class,
                () -> PublicSearchRequests.parse(body == null ? null : json.readTree(body)))).as(label).isNotNull();
    }

    static Stream<Arguments> bodiesOutsideTheContract() {
        var rows = new ArrayList<Arguments>();
        for (String body : new String[]{"\"napa\"", "[]", "5", "null", "{\"q\":\"napa\",\"size\":5}", "{}",
                "{\"q\":5}", "{\"q\":null}", "{\"q\":[\"napa\"]}"}) {
            rows.add(Arguments.of("body " + body, body));
        }
        rows.add(Arguments.of("Java null", null));
        for (String value : new String[]{"\"abc\"", "5", "true", "\"\"", "{}"}) {
            rows.add(Arguments.of("categoryId " + value, "{\"q\":\"napa\",\"categoryId\":" + value + "}"));
        }
        for (String field : new String[]{"price", "sort"}) {
            for (String value : new String[]{"\"any\"", "\"best_match\"", "\"CHEAP\"", "\"\"", "1", "true"}) {
                rows.add(Arguments.of(field + " " + value, "{\"q\":\"napa\",\"" + field + "\":" + value + "}"));
            }
        }
        return rows.stream();
    }

    @Test
    void optionalFieldsAreReadOrDefaultWhenAbsentOrNull() {
        var expected = new PublicSearchRequests.Search("napa", null, PublicSearchRequests.PriceBucket.ANY,
                PublicSearchRequests.Sort.BEST_MATCH, 0);
        assertThat(parse("{\"q\":\" Napa \"}")).isEqualTo(expected);
        assertThat(parse("{\"q\":\"Napa\",\"categoryId\":null,\"price\":null,\"sort\":null,\"page\":null}"))
                .isEqualTo(expected);
        assertThat(parse("{\"q\":\"napa\",\"categoryId\":\"" + ID + "\"}").categoryId()).isEqualTo(UUID.fromString(ID));
        assertThat(parse("{\"q\":\"napa\",\"categoryId\":\"" + ID.toUpperCase(Locale.ROOT) + "\"}").categoryId())
                .isEqualTo(UUID.fromString(ID));
        for (var bucket : PublicSearchRequests.PriceBucket.values()) {
            assertThat(parse("{\"q\":\"napa\",\"price\":\"" + bucket.name() + "\"}").price()).isEqualTo(bucket);
        }
        for (var sort : PublicSearchRequests.Sort.values()) {
            assertThat(parse("{\"q\":\"napa\",\"sort\":\"" + sort.name() + "\"}").sort()).isEqualTo(sort);
        }
    }

    @Test
    void pageIsAnIntegerFromZeroToNine() {
        assertThat(parse("{\"q\":\"napa\"}").page()).isZero();
        assertThat(parse("{\"q\":\"napa\",\"page\":0}").page()).isZero();
        assertThat(parse("{\"q\":\"napa\",\"page\":9}").page()).isEqualTo(9);
        for (String value : new String[]{"-1", "10", "1.5", "1.0", "\"1\"", "10000000000", "99999999999999999999999",
                "true", "[]"}) {
            var error = catchThrowableOfType(InvalidCatalogException.class,
                    () -> parse("{\"q\":\"napa\",\"page\":" + value + "}"));
            assertThat(error).as(value).isNotNull();
            assertThat(error.field()).isEqualTo("page");
        }
    }

    @Test
    void priceBucketsAreInclusiveTwoDecimalBounds() {
        assertBounds(PublicSearchRequests.PriceBucket.ANY, null, null);
        assertBounds(PublicSearchRequests.PriceBucket.UNDER_100, null, "99.99");
        assertBounds(PublicSearchRequests.PriceBucket.FROM_100_TO_500, "100.00", "500.00");
        assertBounds(PublicSearchRequests.PriceBucket.OVER_500, "500.01", null);
    }

    @Test
    void likeEscapingTreatsWildcardsAndBackslashLiterally() {
        assertThat(PublicSearchRequests.escapeLike("50%")).isEqualTo("50\\%");
        assertThat(PublicSearchRequests.escapeLike("a_b")).isEqualTo("a\\_b");
        assertThat(PublicSearchRequests.escapeLike("a\\b")).isEqualTo("a\\\\b");
        assertThat(PublicSearchRequests.escapeLike("\\%_")).isEqualTo("\\\\\\%\\_");
        var search = parse("{\"q\":\"a%_\\\\b\"}");
        assertThat(search.q()).isEqualTo("a%_\\b");
        assertThat(search.prefix()).isEqualTo("a\\%\\_\\\\b%");
        assertThat(search.contains()).isEqualTo("%a\\%\\_\\\\b%");
    }

    @Test
    void fuzzyMatchingStartsAtFourAndDescriptionAtThreeCharacters() {
        assertThat(parse("{\"q\":\"abc\"}").fuzzy()).isFalse();
        assertThat(parse("{\"q\":\"abcd\"}").fuzzy()).isTrue();
        assertThat(parse("{\"q\":\"ab\"}").searchDescription()).isFalse();
        assertThat(parse("{\"q\":\"abc\"}").searchDescription()).isTrue();
    }

    @Test
    void failuresNeverCarryTheInput() {
        String secret = "Secretmedicine";
        for (String body : new String[]{"{\"q\":\"" + secret + "\\n\"}", "{\"q\":\"" + secret.repeat(10) + "\"}",
                "{\"q\":\"" + secret + "\",\"price\":\"" + secret + "\"}",
                "{\"q\":\"" + secret + "\",\"sort\":\"" + secret + "\"}",
                "{\"q\":\"" + secret + "\",\"categoryId\":\"" + secret + "\"}",
                "{\"q\":\"" + secret + "\",\"" + secret + "\":1}"}) {
            var error = catchThrowableOfType(InvalidCatalogException.class, () -> parse(body));
            assertThat(error).isNotNull();
            assertThat(String.valueOf(error.getMessage())).doesNotContainIgnoringCase(secret);
            assertThat(error.field()).doesNotContainIgnoringCase(secret);
        }
    }

    private PublicSearchRequests.Search parse(String body) {
        JsonNode node = json.readTree(body);
        return PublicSearchRequests.parse(node);
    }

    private static void assertInvalid(Runnable call) {
        assertInvalid("refused search text", call);
    }

    private static void assertInvalid(String row, Runnable call) {
        var error = catchThrowableOfType(InvalidCatalogException.class, call::run);
        assertThat(error).as(row).isNotNull();
        assertThat(error.field()).as(row).isEqualTo("q");
    }

    private static void assertBounds(PublicSearchRequests.PriceBucket bucket, String min, String max) {
        assertThat(bucket.min).isEqualTo(min);
        assertThat(bucket.max).isEqualTo(max);
    }
}
