package bd.mediwish.catalog;

import org.assertj.core.api.ListAssert;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.function.Executable;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;

import static bd.mediwish.catalog.SearchCatalogFixture.body;
import static bd.mediwish.catalog.SearchCatalogFixture.ids;
import static bd.mediwish.catalog.SearchCatalogFixture.names;
import static bd.mediwish.catalog.SearchCatalogFixture.search;
import static bd.mediwish.catalog.SearchCatalogFixture.total;
import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertAll;

/**
 * Ticket 19 relevance on the about-500-Product synthetic catalog (I1, e2e test plan section 8.2): exact, prefix,
 * typo, brand, generic and manufacturer queries. Every query carries the catalog's category, so the filler rows are
 * the only other matches it can have.
 */
@Tag("integration")
class PublicSearchRelevanceIT {
    private static final List<String> NAPAS = List.of("NAPA", "NAPA_EXTEND", "NAPA_EXTRA");

    /** A query, what the card names must show, and the probes no filler may come before. */
    private record Row(String query, List<String> probes, Consumer<ListAssert<Object>> names) {}

    private static final List<Row> ROWS = List.of(
            row("napa", NAPAS, names -> names.startsWith("Napa", "Napa Extend 665", "Napa Extra")),
            row("nap", NAPAS, names -> names.startsWith("Napa", "Napa Extend 665", "Napa Extra")),
            row("napa ex", List.of("NAPA_EXTEND", "NAPA_EXTRA"),
                    names -> names.startsWith("Napa Extend 665", "Napa Extra")),
            row("ace", List.of("ACE", "ACE_PLUS"), names -> names.startsWith("Ace 500", "Ace Plus")),
            // Typos still find the Product. "nappa" expects any one Napa probe first.
            row("nappa", List.of(),
                    names -> names.first().isIn("Napa", "Napa Extend 665", "Napa Extra")),
            row("paracetmol", List.of("NAPA", "NAPA_EXTEND", "NAPA_EXTRA", "ACE", "ACE_PLUS"),
                    names -> names.doesNotContain("Seclo 20", "Losectil 20", "Maxpro 20")),
            row("thermomter", List.of("THERMO"),
                    names -> names.first().isEqualTo("Digital Thermometer")),
            // An end-of-word typo (0.667); "seklo" scores only 0.333, below the 0.45 threshold.
            row("seclu", List.of("SECLO"), names -> names.contains("Seclo 20")),
            row("seclo", List.of("SECLO"), names -> {
                names.doesNotContain("Losectil 20");
                names.first().isEqualTo("Seclo 20");
            }),
            // Same tier for every match, so the order is lower(name).
            row("omeprazol", List.of("SECLO", "LOSECTIL", "MAXPRO"),
                    names -> names.containsExactly("Losectil 20", "Maxpro 20", "Seclo 20")),
            row("square", List.of("ACE", "ACE_PLUS", "SECLO", "ZIMAX", "FEXO"),
                    names -> names.containsExactly("Ace 500", "Ace Plus", "Fexo 120", "Seclo 20",
                            "Zimax 500")),
            row("montelukast", List.of("MONAS"), names -> names.containsExactly("Monas 10")),
            row("wwwwvvvv", List.of(), names -> names.isEmpty()));

    @Test
    void everyRelevanceQueryRanksItsProbesAboveTheFiller() throws Exception {
        try (var api = DiscountTestApi.start()) {
            var catalog = SearchCatalogFixture.seedCatalog(api, api.actor("ADMIN"));
            var checks = new ArrayList<Executable>();
            for (Row row : ROWS) {
                checks.add(() -> verify(row, catalog,
                        search(api, body(row.query(), "categoryId", catalog.categoryId().toString()))));
            }
            assertAll(checks);
        }
    }

    /** Each expected probe is found, and every card up to the last expected one is a probe, never a filler row. */
    private static void verify(Row row, SearchCatalogFixture.Catalog catalog, Map<String, Object> page) {
        var as = "query " + row.query();
        row.names().accept(assertThat(names(page)).as(as));
        var found = ids(page);
        int last = 0;
        for (Object probe : row.probes().stream().map(catalog::probeId).toList()) {
            int index = found.indexOf(probe);
            assertThat(index).as("%s: expected probe found", as).isNotNegative();
            last = Math.max(last, index);
        }
        if (found.isEmpty()) {
            assertThat(total(page)).as(as).isZero();
        } else {
            assertThat(found.subList(0, last + 1)).as("%s: no filler before the last expected probe", as)
                    .allMatch(catalog.probeIds()::contains);
        }
    }

    private static Row row(String query, List<String> probes, Consumer<ListAssert<Object>> names) {
        return new Row(query, probes, names);
    }
}
