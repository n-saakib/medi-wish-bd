package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static bd.mediwish.catalog.SearchCatalogFixture.body;
import static bd.mediwish.catalog.SearchCatalogFixture.ids;
import static bd.mediwish.catalog.SearchCatalogFixture.names;
import static bd.mediwish.catalog.SearchCatalogFixture.search;
import static bd.mediwish.catalog.SearchCatalogFixture.total;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 19 relevance on the about-500-Product synthetic catalog (I1, e2e test plan section 8.2): exact, prefix,
 * typo, brand, generic and manufacturer queries. Every query carries the catalog's category, so rows of other classes
 * sharing the run database cannot change the expected lists. Written test-first: each case fails on its first search.
 */
@Tag("integration")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class PublicSearchRelevanceIT {
    private DiscountTestApi api;
    private SearchCatalogFixture.Catalog catalog;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start();
        catalog = SearchCatalogFixture.seedCatalog(api, api.actor("ADMIN"));
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    @Test
    void exactAndPrefixQueriesPutNameMatchesFirst() throws Exception {
        assertThat(names(find("napa"))).startsWith("Napa", "Napa Extend 665", "Napa Extra");
        assertThat(names(find("nap"))).startsWith("Napa", "Napa Extend 665", "Napa Extra");
        assertThat(names(find("napa ex"))).startsWith("Napa Extend 665", "Napa Extra");
        assertThat(names(find("ace"))).startsWith("Ace 500", "Ace Plus");
    }

    @Test
    void typoQueriesStillFindTheProduct() throws Exception {
        assertThat(names(find("nappa"))).first().isIn("Napa", "Napa Extend 665", "Napa Extra");
        assertThat(ids(find("paracetmol")))
                .contains(probes("NAPA", "NAPA_EXTEND", "NAPA_EXTRA", "ACE", "ACE_PLUS").toArray())
                .doesNotContain(probes("SECLO", "LOSECTIL", "MAXPRO").toArray());
        assertThat(names(find("thermomter"))).first().isEqualTo("Digital Thermometer");
        // An end-of-word typo (0.667); "seklo" scores only 0.333, below the 0.45 threshold.
        assertThat(names(find("seclu"))).contains("Seclo 20");
    }

    @Test
    void brandGenericAndManufacturerQueries() throws Exception {
        var seclo = names(find("seclo"));
        assertThat(seclo).first().isEqualTo("Seclo 20");
        assertThat(seclo).doesNotContain("Losectil 20");
        // Same tier for every match, so the order is lower(name).
        assertThat(names(find("omeprazol"))).containsExactly("Losectil 20", "Maxpro 20", "Seclo 20");
        assertThat(names(find("square")))
                .containsExactly("Ace 500", "Ace Plus", "Fexo 120", "Seclo 20", "Zimax 500");
        assertThat(names(find("montelukast"))).containsExactly("Monas 10");
    }

    @Test
    void unrelatedQueriesReturnNothingAndFillerNeverOutranksAProbe() throws Exception {
        var unrelated = find("wwwwvvvv");
        assertThat(total(unrelated)).isZero();
        assertThat(ids(unrelated)).isEmpty();

        // For every query of the cases above: each expected probe is found, and every card up to the last
        // expected probe is a probe, never a filler row. "nappa" expects any one Napa probe first.
        var expected = new LinkedHashMap<String, List<Object>>();
        expected.put("napa", probes("NAPA", "NAPA_EXTEND", "NAPA_EXTRA"));
        expected.put("nap", probes("NAPA", "NAPA_EXTEND", "NAPA_EXTRA"));
        expected.put("napa ex", probes("NAPA_EXTEND", "NAPA_EXTRA"));
        expected.put("ace", probes("ACE", "ACE_PLUS"));
        expected.put("nappa", List.of());
        expected.put("paracetmol", probes("NAPA", "NAPA_EXTEND", "NAPA_EXTRA", "ACE", "ACE_PLUS"));
        expected.put("thermomter", probes("THERMO"));
        expected.put("seclu", probes("SECLO"));
        expected.put("seclo", probes("SECLO"));
        expected.put("omeprazol", probes("SECLO", "LOSECTIL", "MAXPRO"));
        expected.put("square", probes("ACE", "ACE_PLUS", "SECLO", "ZIMAX", "FEXO"));
        expected.put("montelukast", probes("MONAS"));
        var probeIds = catalog.probeIds();
        for (var query : expected.entrySet()) {
            var found = ids(find(query.getKey()));
            int last = 0;
            for (Object probe : query.getValue()) {
                int index = found.indexOf(probe);
                assertThat(index).as("expected probe found").isNotNegative();
                last = Math.max(last, index);
            }
            if (query.getValue().isEmpty()) {
                assertThat(found).as("typo query finds a Napa probe first").isNotEmpty();
                assertThat(found.getFirst()).isIn(probes("NAPA", "NAPA_EXTEND", "NAPA_EXTRA"));
            }
            assertThat(found.subList(0, last + 1)).as("no filler before the last expected probe")
                    .allMatch(probeIds::contains);
        }
    }

    private Map<String, Object> find(String q) throws Exception {
        return search(api, body(q, "categoryId", catalog.categoryId().toString()));
    }

    private List<Object> probes(String... keys) {
        return java.util.Arrays.stream(keys).map(catalog::probeId).toList();
    }
}
