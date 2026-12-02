package bd.mediwish.catalog;

import org.junit.jupiter.api.Test;

import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

import static bd.mediwish.catalog.SearchCatalogFixture.CATALOG_SIZE;
import static bd.mediwish.catalog.SearchCatalogFixture.FILLER_COUNT;
import static bd.mediwish.catalog.SearchCatalogFixture.FILLER_LETTERS;
import static bd.mediwish.catalog.SearchCatalogFixture.FILLER_SQL;
import static bd.mediwish.catalog.SearchCatalogFixture.PROBES;
import static bd.mediwish.catalog.SearchCatalogFixture.WORD_LETTERS;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** The Ticket 19 relevance fixture is well-formed before any IT relies on it. */
class SearchCatalogFixtureTest {
    /** Shared on purpose: every filler manufacturer ends in it, as two probe manufacturers do. */
    private static final String SHARED_SUFFIX = "pharma";

    @Test
    void probesHaveUniqueKeysAndNamesAndFillTheCatalogToFiveHundred() {
        assertThat(PROBES).hasSize(12);
        assertThat(PROBES).extracting(SearchCatalogFixture.Probe::key).doesNotHaveDuplicates();
        assertThat(PROBES).extracting(probe -> probe.name().toLowerCase(Locale.ROOT)).doesNotHaveDuplicates();
        assertThat(PROBES.size() + FILLER_COUNT).isEqualTo(CATALOG_SIZE);
    }

    @Test
    void everyMedicineHasAGenericNameAndDosageFormAndEquipmentHasNeither() {
        for (var probe : PROBES) {
            assertThat(probe.kind()).isIn("MEDICINE", "EQUIPMENT");
            assertThat(probe.name()).isNotBlank().hasSizeLessThanOrEqualTo(160);
            assertThat(probe.sellingPrice()).matches("[1-9][0-9]*\\.[0-9]{2}");
            if (probe.kind().equals("MEDICINE")) {
                assertThat(probe.genericName()).as(probe.key()).isNotBlank();
                assertThat(probe.dosageForm()).as(probe.key()).isNotBlank();
            } else {
                assertThat(probe.genericName()).as(probe.key()).isNull();
                assertThat(probe.dosageForm()).as(probe.key()).isNull();
            }
        }
        assertThat(PROBES).filteredOn(probe -> probe.kind().equals("EQUIPMENT")).extracting(SearchCatalogFixture.Probe::key)
                .containsExactly("THERMO");
    }

    @Test
    void fillerSqlInsertsTheExpectedRowCountIntoTheRunSchemaAndHoldsNoProbeWord() {
        assertThat(FILLER_SQL).contains("generate_series(1, " + FILLER_COUNT + ")");
        assertThat(FILLER_SQL).contains("INSERT INTO products (").doesNotContain("mw_it_").doesNotContain(".products");
        assertThat(FILLER_SQL.chars().filter(c -> c == '?')).hasSize(4);
        String sql = FILLER_SQL.toLowerCase(Locale.ROOT);
        var words = new HashSet<String>();
        for (var probe : PROBES) words.addAll(SearchCatalogFixture.probeWords(probe));
        words.remove(SHARED_SUFFIX);
        assertThat(words).contains("napa", "paracetamol", "seclo", "omeprazole", "square", "thermometer");
        for (String word : words) assertThat(sql).as("probe word in filler SQL").doesNotContain(word);
    }

    @Test
    void fillerLettersCannotSpellAnyRelevanceQuery() {
        for (char excluded : new char[] {'a', 'c', 'e', 'w'}) assertThat(FILLER_LETTERS).doesNotContain("" + excluded);
        assertThat(FILLER_SQL).contains("'0123456789abcdef', '" + FILLER_LETTERS + "'");
        var queries = List.of("napa", "nap", "napa ex", "ace", "nappa", "paracetmol", "thermomter", "seclu", "seclo",
                "omeprazol", "square", "montelukast", "wwwwvvvv");
        for (String query : queries) {
            assertThat(query.chars().anyMatch(c -> c != ' ' && FILLER_LETTERS.indexOf(c) < 0))
                    .as("a relevance query needs a letter no filler word has").isTrue();
            assertThat(SHARED_SUFFIX).doesNotContain(query);
        }
    }

    @Test
    void wordsAreTenAllowedLettersAndTyposChangeExactlyTheFifth() {
        String first = SearchCatalogFixture.word();
        assertThat(first).hasSize(10).matches("[" + WORD_LETTERS + "]{10}");
        assertThat(WORD_LETTERS).doesNotContain("q").doesNotContain("x").doesNotContain("z");
        assertThat(SearchCatalogFixture.word()).isNotEqualTo(first);
        String typo = SearchCatalogFixture.typo(first);
        assertThat(typo).hasSize(10).isNotEqualTo(first).startsWith(first.substring(0, 4))
                .endsWith(first.substring(5));
        assertThat(typo.charAt(4)).isEqualTo('x');
    }

    @Test
    void searchPageCheckRejectsAWrongSizeAnExtraKeyAndDuplicateIds() {
        var card = new LinkedHashMap<String, Object>();
        card.put("id", "6f0c1f0e-3d0b-4c58-9d3a-0d7a2f6f5a11");
        card.put("name", "Synthetic");
        card.put("genericName", null);
        card.put("saleUnit", "1 piece");
        card.put("image", null);
        card.put("price", PublicCatalogIT.price("10.00", "10.00", "0.00", null));
        var valid = new HashMap<String, Object>(Map.of("items", List.of(card), "page", 0,
                "size", 24, "totalItems", 1));
        SearchCatalogFixture.assertSearchPage(valid, Map.of("q", "synthetic"));

        var wrongSize = new HashMap<>(valid);
        wrongSize.put("size", 25);
        assertThatThrownBy(() ->
                SearchCatalogFixture.assertSearchPage(wrongSize, Map.of("q", "synthetic")))
                .isInstanceOf(AssertionError.class);
        var extraKey = new HashMap<>(valid);
        extraKey.put("q", "synthetic");
        assertThatThrownBy(() ->
                SearchCatalogFixture.assertSearchPage(extraKey, Map.of("q", "synthetic")))
                .isInstanceOf(AssertionError.class);
        var duplicate = new HashMap<>(valid);
        duplicate.put("items", List.of(card, card));
        assertThatThrownBy(() ->
                SearchCatalogFixture.assertSearchPage(duplicate, Map.of("q", "synthetic")))
                .isInstanceOf(AssertionError.class);
    }
}
