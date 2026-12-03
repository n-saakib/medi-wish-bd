package bd.mediwish.catalog;

import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static bd.mediwish.catalog.CatalogExportIT.EXPORT;
import static bd.mediwish.catalog.CatalogExportIT.id;
import static bd.mediwish.catalog.CatalogExportIT.threeProducts;
import static bd.mediwish.catalog.CatalogImportTestApi.report;
import static bd.mediwish.catalog.StaffCatalogImportIT.expected;
import static bd.mediwish.catalog.StaffCatalogImportIT.problem;
import static org.assertj.core.api.Assertions.assertThat;

/** A file the export just wrote imports again unchanged, for both formats and both staff roles (Tickets 21 + 22). */
@Tag("integration")
@Tag("contract")
@Tag("regression")
class CatalogExchangeRoundTripIT {
    @Test
    @Tag("sanity")
    void anExportedCsvOrXlsxReimportsWithEveryRowUnchangedForAdminAndModerator() throws Exception {
        try (var imports = CatalogImportTestApi.start()) {
            var api = imports.catalog;
            var admin = api.actor("ADMIN");
            var moderator = api.actor("MODERATOR");
            var products = new ArrayList<>(threeProducts(api, admin));
            var guarded = CatalogTestApi.draft("MEDICINE", id(api.category(admin, "'Quoted category")));
            guarded.put("name", "'Quoted নাপা");
            guarded.put("brandName", "＝Wide brand");
            guarded.put("description", "＠ home, line one\nline two");
            products.add(api.price(admin, api.createProduct(admin, guarded), "25.00", "30.00"));

            for (var actor : List.of(admin, moderator)) {
                for (String format : List.of("csv", "xlsx")) {
                    var download = api.download(actor, EXPORT + "?format=" + format);
                    assertThat(download.statusCode()).as(format).isEqualTo(200);
                    byte[] file = download.body();
                    String name = "export." + format;
                    var unchanged = expected(false, products.size(), 0, 0, products.size(), 0);
                    assertThat(report(imports.preview(actor, name, file))).as(format).isEqualTo(unchanged);
                    unchanged.put("applied", true);
                    assertThat(report(imports.apply(actor, UUID.randomUUID(), name, file))).as(format)
                            .isEqualTo(unchanged);
                }
            }
            for (var product : products) {
                assertThat(api.get(admin, product.get("id"))).containsEntry("version", product.get("version"))
                        .containsEntry("name", product.get("name"))
                        .containsEntry("brandName", product.get("brandName"))
                        .containsEntry("description", product.get("description"));
            }
        }
    }

    @Test
    void anExportedValueThatStartsLikeAFormulaIsStillRefusedOnImport() throws Exception {
        try (var imports = CatalogImportTestApi.start()) {
            var api = imports.catalog;
            var admin = api.actor("ADMIN");
            var draft = CatalogTestApi.draft("EQUIPMENT", id(api.category(admin, "Formula category")));
            draft.put("name", "Dash gauze");
            draft.put("description", "-for wounds");
            api.createProduct(admin, draft);

            for (String format : List.of("csv", "xlsx")) {
                byte[] file = api.download(admin, EXPORT + "?format=" + format).body();
                Map<String, Object> report = report(imports.preview(admin, "export." + format, file));
                assertThat(report).as(format).containsEntry("problemRows", 1)
                        .containsEntry("problems", List.of(problem(2, "description", "FORMULA", "Dash gauze")));
            }
        }
    }
}
