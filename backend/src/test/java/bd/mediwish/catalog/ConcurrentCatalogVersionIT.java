package bd.mediwish.catalog;

import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;

import java.net.http.HttpResponse;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static bd.mediwish.catalog.CatalogImportTestApi.createRow;
import static bd.mediwish.catalog.CatalogImportTestApi.csv;
import static bd.mediwish.catalog.CatalogImportTestApi.report;
import static bd.mediwish.catalog.CatalogImportTestApi.updateRow;
import static bd.mediwish.catalog.CatalogVersionIT.upload;
import static bd.mediwish.catalog.CatalogVersionIT.version;
import static bd.mediwish.catalog.ConcurrentCatalogIT.raceUnderLock;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 20 T5 (V-8): the version counter is each transaction's last lock, so overlapping catalog commands on
 * different rows both commit without a timeout, and twins on one row bump once for the one write that commits.
 * The import race uses a 10 s datasource socket timeout (headroom for a slow machine while the import waits);
 * the twin races use 15 s. A counter held for longer than a commit still fails the run.
 */
@Tag("integration")
@Tag("recovery")
class ConcurrentCatalogVersionIT {
    private static final int ROUNDS = 5;
    private static final String LOCK_PRODUCT = "SELECT id FROM products WHERE id = ? FOR UPDATE";
    private static final String LOCK_CATEGORY = "SELECT id FROM product_categories WHERE id = ? FOR UPDATE";

    /**
     * The import updates its first Product, then waits on a held lock its later create row needs (the Category
     * foreign-key check). A bump at {@code markChanged()} would hold the counter through that wait and stall the
     * outside edit past the 10 s socket timeout; a bump at commit lets the edit commit and bump first.
     */
    @Test
    void anEditOutsideAnImportPausedAfterItsFirstWriteCommitsAndBumpsWhileTheImportWaits() throws Exception {
        try (var imports = CatalogImportTestApi.start(10).requestTimeout(Duration.ofSeconds(15))) {
            var api = imports.catalog;
            var admin = api.actor("ADMIN");
            UUID categoryId = categoryId(api, admin);
            for (int round = 0; round < ROUNDS; round++) {
                var held = api.category(admin, "Held " + UUID.randomUUID());
                var imported = api.equipment(admin, categoryId);
                var edited = api.equipment(admin, categoryId);
                byte[] file = csv(List.of(
                        updateRow(imported, Map.of("name", "Imported " + round + " " + UUID.randomUUID())),
                        createRow("EQUIPMENT", "Created " + round + " " + UUID.randomUUID(),
                                (String) held.get("name"))));
                var edit = CatalogTestApi.catalogBody(edited, Map.of("name", "Edited " + round + " " + UUID.randomUUID()));
                long before = version(api.application());

                Future<HttpResponse<String>> importing;
                try (Connection blocker = api.database().connect();
                     var executor = Executors.newSingleThreadExecutor()) {
                    blocker.setAutoCommit(false);
                    int blockerPid = lock(blocker, id(held));
                    try {
                        importing = executor.submit(() -> imports.apply(admin, UUID.randomUUID(), "paused.csv", file));
                        ConcurrentCatalogIT.awaitBlocked(api, blockerPid, 1);
                        assertThat(api.database().single("SELECT count(*) FROM pg_stat_activity "
                                + "WHERE datname = current_database() AND usename = current_user "
                                + "AND wait_event_type = 'Lock' AND ? = ANY(pg_blocking_pids(pid)) "
                                + "AND query ILIKE 'insert into products%'", Long.class, blockerPid))
                                .as("the import waits on its create row, after its update row was written").isOne();

                        var reply = api.send("PUT", "/api/staff/products/" + edited.get("id"), admin, edit);

                        assertThat(reply.statusCode()).as("edit while the import waits: %s", reply.body())
                                .isEqualTo(200);
                        assertThat(version(api.application())).isEqualTo(before + 1);
                    } finally {
                        blocker.rollback();
                    }
                    assertThat(report(importing.get(12, TimeUnit.SECONDS))).containsEntry("applied", true)
                            .containsEntry("updated", 1).containsEntry("created", 1);
                }
                assertThat(api.get(admin, edited.get("id"))).containsEntry("name", edit.get("name"));
                assertThat(version(api.application())).isEqualTo(before + 2);
            }
        }
    }

    private static int lock(Connection blocker, UUID categoryId) throws Exception {
        try (PreparedStatement statement = blocker.prepareStatement(LOCK_CATEGORY)) {
            statement.setObject(1, categoryId);
            statement.execute();
        }
        try (var statement = blocker.createStatement(); var result = statement.executeQuery("SELECT pg_backend_pid()")) {
            result.next();
            return result.getInt(1);
        }
    }

    @Test
    void staleTwinsWithDifferentValuesHaveOneWinnerAndOneBump() throws Exception {
        try (var api = CatalogTestApi.start(15)) {
            var admin = api.actor("ADMIN");
            UUID categoryId = categoryId(api, admin);
            for (int round = 0; round < ROUNDS; round++) {
                var product = api.equipment(admin, categoryId);
                String path = "/api/staff/products/" + product.get("id");
                var first = CatalogTestApi.catalogBody(product, Map.of("name", "First " + UUID.randomUUID()));
                var second = CatalogTestApi.catalogBody(product, Map.of("name", "Second " + UUID.randomUUID()));
                long before = version(api.application());

                var replies = raceUnderLock(api, LOCK_PRODUCT, List.of(id(product)),
                        () -> api.send("PUT", path, admin, first), () -> api.send("PUT", path, admin, second));

                assertThat(replies).extracting(HttpResponse::statusCode).containsExactlyInAnyOrder(200, 409);
                assertError(replies.stream().filter(reply -> reply.statusCode() == 409).findFirst().orElseThrow(),
                        409, "STALE_UPDATE");
                assertThat(version(api.application())).isEqualTo(before + 1);
            }
        }
    }

    @Test
    void identicalTwinsBothSucceedBecauseTheSecondIsANoOpAndBumpOnce() throws Exception {
        try (var api = CatalogTestApi.start(15)) {
            var admin = api.actor("ADMIN");
            UUID categoryId = categoryId(api, admin);
            for (int round = 0; round < ROUNDS; round++) {
                var product = api.equipment(admin, categoryId);
                String path = "/api/staff/products/" + product.get("id");
                var edit = CatalogTestApi.catalogBody(product, Map.of("name", "Twin " + UUID.randomUUID()));
                long before = version(api.application());

                var replies = raceUnderLock(api, LOCK_PRODUCT, List.of(id(product)),
                        () -> api.send("PUT", path, admin, edit), () -> api.send("PUT", path, admin, edit));

                assertThat(replies).extracting(HttpResponse::statusCode).containsExactly(200, 200);
                assertThat(api.get(admin, product.get("id"))).containsEntry("name", edit.get("name"))
                        .containsEntry("version", 1);
                assertThat(version(api.application())).isEqualTo(before + 1);
            }
        }
    }

    @Test
    void identicalAltTextTwinsHaveOneWinnerBecauseAltTextHasNoNoOpCheck() throws Exception {
        try (var api = CatalogTestApi.start(15)) {
            var admin = api.actor("ADMIN");
            UUID categoryId = categoryId(api, admin);
            byte[] png = ProductImageTestApi.png(2, 2);
            for (int round = 0; round < ROUNDS; round++) {
                var product = api.equipment(admin, categoryId);
                UUID image = UUID.randomUUID();
                assertThat(upload(api.application(), admin, product, image, png, Map.of("altText", "Front"))
                        .statusCode()).isEqualTo(201);
                String path = "/api/staff/products/" + product.get("id") + "/images/" + image;
                var body = Map.of("altText", "Twin " + round, "version", 0);
                long before = version(api.application());

                var replies = raceUnderLock(api, LOCK_PRODUCT, List.of(id(product)),
                        () -> api.send("PUT", path, admin, body), () -> api.send("PUT", path, admin, body));

                assertThat(replies).extracting(HttpResponse::statusCode).containsExactlyInAnyOrder(200, 409);
                assertError(replies.stream().filter(reply -> reply.statusCode() == 409).findFirst().orElseThrow(),
                        409, "STALE_UPDATE");
                assertThat(version(api.application())).isEqualTo(before + 1);
            }
        }
    }

    private static UUID categoryId(CatalogTestApi api, CatalogTestApi.Actor actor) throws Exception {
        return id(api.category(actor, "Version race " + UUID.randomUUID()));
    }

    private static UUID id(Map<String, Object> object) { return UUID.fromString((String) object.get("id")); }
}
