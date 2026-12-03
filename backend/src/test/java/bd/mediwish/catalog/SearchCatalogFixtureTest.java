package bd.mediwish.catalog;

import org.junit.jupiter.api.Test;

import java.util.HashSet;
import java.util.List;
import java.util.Locale;

import static bd.mediwish.catalog.SearchCatalogFixture.FILLER_LETTERS;
import static bd.mediwish.catalog.SearchCatalogFixture.FILLER_SQL;
import static bd.mediwish.catalog.SearchCatalogFixture.PROBES;
import static bd.mediwish.catalog.SearchCatalogFixture.WORD_LETTERS;
import static org.assertj.core.api.Assertions.assertThat;

/** The relevance fixture cannot make a relevance IT pass or fail by accident: filler rows never match a probe query. */
class SearchCatalogFixtureTest {
    /** Shared on purpose: every filler manufacturer ends in it, as two probe manufacturers do. */
    private static final String SHARED_SUFFIX = "pharma";

    @Test
    void fillerHoldsNoProbeWordAndItsLettersCannotSpellAnyRelevanceQuery() {
        String sql = FILLER_SQL.toLowerCase(Locale.ROOT);
        var words = new HashSet<String>();
        for (var probe : PROBES) words.addAll(SearchCatalogFixture.probeWords(probe));
        words.remove(SHARED_SUFFIX);
        assertThat(words).contains("napa", "paracetamol", "seclo", "omeprazole", "square", "thermometer");
        for (String word : words) assertThat(sql).as("probe word in filler SQL").doesNotContain(word);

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
}
