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
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static bd.mediwish.catalog.CatalogImportTestApi.createRow;
import static bd.mediwish.catalog.CatalogImportTestApi.csv;
import static bd.mediwish.catalog.CatalogImportTestApi.report;
import static bd.mediwish.catalog.CatalogImportTestApi.updateRow;
import static bd.mediwish.catalog.CatalogVersionIT.version;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * T6 (AC3) overlapping imports and edits, started together through a barrier and repeated five times; files stay
 * small because the datasource socket timeout is 3 s. Every allowed interleaving is asserted; none sleeps.
 */
@Tag("integration")
@Tag("recovery")
class ConcurrentCatalogImportIT {
    private static final int ROUNDS = 5;
    private static final String LOCK_CATEGORY = "SELECT id FROM product_categories WHERE id = ? FOR UPDATE";
    /** Well above the 3 s datasource socket timeout, well below the default two minutes. */
    private static final Duration RACE_TIMEOUT = Duration.ofSeconds(15);

    @Test
    void sameIdAndFileTwiceGiveOneImportAndTheSameReport() throws Exception {
        try (var imports = CatalogImportTestApi.start().requestTimeout(RACE_TIMEOUT)) {
            var api = imports.catalog;
            var moderator = api.actor("MODERATOR");
            String category = category(api, moderator);
            for (int round = 0; round < ROUNDS; round++) {
                String name = "Same id " + round + " " + UUID.randomUUID();
                byte[] file = csv(List.of(createRow("EQUIPMENT", name, category)));
                UUID id = UUID.randomUUID();
                var replies = race(() -> imports.apply(moderator, id, "same.csv", file),
                        () -> imports.apply(moderator, id, "same.csv", file));
                assertThat(report(replies.get(0))).isEqualTo(report(replies.get(1)))
                        .containsEntry("applied", true).containsEntry("created", 1);
                assertThat(api.database().single("SELECT count(*) FROM catalog_imports WHERE id = ?", Long.class, id))
                        .isOne();
                assertThat(api.database().single("SELECT count(*) FROM products WHERE name = ?", Long.class, name))
                        .isOne();
            }
        }
    }

    @Test
    void differentIdsWithTheSameCreatingFileCreateOnce() throws Exception {
        try (var imports = CatalogImportTestApi.start().requestTimeout(RACE_TIMEOUT)) {
            var api = imports.catalog;
            var moderator = api.actor("MODERATOR");
            String category = category(api, moderator);
            for (int round = 0; round < ROUNDS; round++) {
                String name = "Same file " + round + " " + UUID.randomUUID();
                byte[] file = csv(List.of(createRow("EQUIPMENT", name, category)));
                var replies = race(() -> imports.apply(moderator, UUID.randomUUID(), "file.csv", file),
                        () -> imports.apply(moderator, UUID.randomUUID(), "file.csv", file));
                assertThat(replies).extracting(HttpResponse::statusCode).containsExactlyInAnyOrder(200, 409);
                var winner = replies.stream().filter(reply -> reply.statusCode() == 200).findFirst().orElseThrow();
                assertThat(report(winner)).containsEntry("applied", true).containsEntry("created", 1);
                assertError(replies.stream().filter(reply -> reply.statusCode() == 409).findFirst().orElseThrow(),
                        409, "IMPORT_ALREADY_APPLIED");
                assertThat(api.database().single("SELECT count(*) FROM products WHERE name = ?", Long.class, name))
                        .isOne();
                assertThat(api.database().single("SELECT count(*) FROM product_changes c JOIN products p "
                        + "ON p.id = c.product_id WHERE p.name = ?", Long.class, name)).isOne();
            }
            assertThat(api.database().single("SELECT count(*) FROM catalog_imports", Long.class)).isEqualTo(ROUNDS);
        }
    }

    @Test
    void anImportAndASingleEditOfOneProductNeverLoseAnUpdate() throws Exception {
        try (var imports = CatalogImportTestApi.start().requestTimeout(RACE_TIMEOUT)) {
            var api = imports.catalog;
            var moderator = api.actor("MODERATOR");
            var admin = api.actor("ADMIN");
            UUID categoryId = UUID.fromString((String) api.category(admin, "Edit race " + UUID.randomUUID()).get("id"));
            for (int round = 0; round < ROUNDS; round++) {
                var product = api.medicine(admin, categoryId);
                String path = "/api/staff/products/" + product.get("id");
                byte[] file = csv(List.of(updateRow(product, Map.of("name", "Imported " + round))));
                var edit = CatalogTestApi.catalogBody(product, Map.of("name", "Edited " + round));
                var replies = race(() -> imports.apply(moderator, UUID.randomUUID(), "edit.csv", file),
                        () -> api.send("PUT", path, admin, edit));
                var imported = report(replies.get(0));
                var stored = api.get(admin, product.get("id"));
                assertThat(stored).containsEntry("version", 1);
                if (Boolean.TRUE.equals(imported.get("applied"))) {
                    assertError(replies.get(1), 409, "STALE_UPDATE");
                    assertThat(stored).containsEntry("name", "Imported " + round);
                } else {
                    assertThat(replies.get(1).statusCode()).isEqualTo(200);
                    assertThat(imported.get("problems")).isEqualTo(List.of(StaffCatalogImportIT.problem(2, "version",
                            "STALE", "Imported " + round)));
                    assertThat(stored).containsEntry("name", "Edited " + round);
                }
                assertThat(api.database().single("SELECT count(*) FROM product_changes WHERE product_id = ?",
                        Long.class, UUID.fromString((String) product.get("id")))).isEqualTo(2);
            }
        }
    }

    @Test
    void twoImportsOfTheSameProductsInOppositeOrderNeverDeadlock() throws Exception {
        try (var imports = CatalogImportTestApi.start().requestTimeout(RACE_TIMEOUT)) {
            var api = imports.catalog;
            var moderator = api.actor("MODERATOR");
            UUID categoryId = UUID.fromString((String) api.category(moderator, "Lock order " + UUID.randomUUID())
                    .get("id"));
            for (int round = 0; round < ROUNDS; round++) {
                var a = api.equipment(moderator, categoryId);
                var b = api.equipment(moderator, categoryId);
                byte[] forward = csv(List.of(updateRow(a, Map.of("name", "Forward A " + round)),
                        updateRow(b, Map.of("name", "Forward B " + round))));
                byte[] backward = csv(List.of(updateRow(b, Map.of("name", "Backward B " + round)),
                        updateRow(a, Map.of("name", "Backward A " + round))));
                var replies = race(() -> imports.apply(moderator, UUID.randomUUID(), "forward.csv", forward),
                        () -> imports.apply(moderator, UUID.randomUUID(), "backward.csv", backward));
                var first = report(replies.get(0));
                var second = report(replies.get(1));
                assertThat(List.of(first.get("applied"), second.get("applied"))).containsExactlyInAnyOrder(true, false);
                var loser = Boolean.TRUE.equals(first.get("applied")) ? second : first;
                assertThat(loser).containsEntry("problemRows", 2);
                assertThat(((List<?>) loser.get("problems")).stream().map(p -> String.valueOf(((Map<?, ?>) p).get("code"))))
                        .containsExactly("STALE", "STALE");
                String prefix = Boolean.TRUE.equals(first.get("applied")) ? "Forward" : "Backward";
                assertThat(api.get(moderator, a.get("id"))).containsEntry("name", prefix + " A " + round)
                        .containsEntry("version", 1);
                assertThat(api.get(moderator, b.get("id"))).containsEntry("name", prefix + " B " + round)
                        .containsEntry("version", 1);
            }
        }
    }

    /**
     * The import updates its first Product, then waits on a held lock its later create row needs (the Category
     * foreign-key check). A bump at {@code markChanged()} would hold the counter through that wait and stall the
     * outside edit past the 10 s socket timeout; a bump at commit lets the edit commit and bump first (Ticket 20 V-8).
     * The 10 s datasource socket timeout is headroom for a slow machine while the import waits.
     */
    @Test
    void anEditOutsideAnImportPausedAfterItsFirstWriteCommitsAndBumpsWhileTheImportWaits() throws Exception {
        try (var imports = CatalogImportTestApi.start(10).requestTimeout(Duration.ofSeconds(15))) {
            var api = imports.catalog;
            var admin = api.actor("ADMIN");
            UUID categoryId = UUID.fromString(
                    (String) api.category(admin, "Version race " + UUID.randomUUID()).get("id"));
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
                    int blockerPid = lock(blocker, UUID.fromString((String) held.get("id")));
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

    private static String category(CatalogTestApi api, CatalogTestApi.Actor actor) throws Exception {
        String name = "Concurrent " + UUID.randomUUID();
        api.category(actor, name);
        return name;
    }

    /** Releases both calls together; any timeout or failure surfaces as a test failure, never a retry. */
    private static List<HttpResponse<String>> race(Callable<HttpResponse<String>> first,
            Callable<HttpResponse<String>> second) throws Exception {
        var executor = Executors.newFixedThreadPool(2);
        try {
            var gate = new CyclicBarrier(2);
            var one = executor.submit(() -> { gate.await(10, TimeUnit.SECONDS); return first.call(); });
            var two = executor.submit(() -> { gate.await(10, TimeUnit.SECONDS); return second.call(); });
            return List.of(one.get(30, TimeUnit.SECONDS), two.get(30, TimeUnit.SECONDS));
        } finally {
            // Never wait for a hung call: interrupt it so a failure is reported at once.
            executor.shutdownNow();
        }
    }
}
