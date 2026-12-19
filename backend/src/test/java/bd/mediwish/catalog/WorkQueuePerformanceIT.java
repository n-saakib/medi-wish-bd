package bd.mediwish.catalog;

import jakarta.persistence.EntityManagerFactory;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.TestMethodOrder;

import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TimeZone;

import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 48 IT-48-10 (K14; no SLA, Ticket 59 owns latency; implementation plan D19 and section 10) on real PostgreSQL:
 * whole-request prepared-statement counts. A read costs the authentication statements plus exactly two (the queues
 * statement and the load statement); that count is the same with 0, 1, 50 and 5,000 open Orders in every queue and with
 * 60 loaded delivery people, for Moderator and Admin alike, and the body stays under 6 KB. At 100,000 Orders (80,000
 * Delivered with a collection, about 20,000 open in the other queues) the timing of the read and the
 * {@code EXPLAIN (ANALYZE, BUFFERS)} plans of the production {@code WorkQueueRepository.QUEUES} and {@code LOAD} are
 * printed as evidence and not asserted; a read over the 3 s {@code socketTimeout} is a {@code 500} and fails. Bulk rows
 * are seeded by SQL in this class's own instance as clones of real Orders ({@link WorkQueueTestApi#bulkOpenOrders}), in
 * chunks so each statement stays under the helper connection's own 3 s timeout, and checked against the SQL oracle. The
 * staff list, detail and report statement counts are pinned by their own {@code *PerformanceIT}, rerun unchanged.
 * Written test-first.
 */
@Tag("integration")
@Tag("performance")
@DisplayName("IT-48-10 work-queue statement counts")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class WorkQueuePerformanceIT {
    private static final int CHUNK = 250;
    private static final int BODY_LIMIT_BYTES = 6 * 1024;
    /** The 100,000-Order volume (E2E 8.1 IT-48-10): 20,000 open (7 per step) and 80,000 Delivered with a collection. */
    private static final int OPEN_STEPS = 2_860;
    private static final int DELIVERED = 80_000;
    private static final long VOLUME_BASE = 0x0A000000L;
    private static final String VOLUME_TAG = "repeat('v', 64)";

    private TimeZone previousZone;
    private DiscountTestApi api;
    private WorkQueueTestApi.Stack stack;
    private WorkQueueTestApi work;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;
    private long authentication;
    private long zero;

    @BeforeAll
    void seed() throws Exception {
        previousZone = TimeZone.getDefault();
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"));
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        stack = WorkQueueTestApi.stack(api);
        work = stack.work();
        moderator = stack.moderator();
        admin = stack.admin();
    }

    @AfterAll
    void close() throws Exception {
        try {
            if (api != null) api.close();
        } finally {
            TimeZone.setDefault(previousZone);
        }
    }

    @BeforeEach
    void resetProviders() { ControlledNotificationProviders.reset(); }

    @AfterEach
    void drain() throws Exception { stack.notifications().drain(); }

    // IT-48-10a: the authentication cost and an empty store
    @Test
    @Order(1)
    @DisplayName("IT-48-10a a read of an empty store costs the authentication statements plus two")
    void anEmptyStoreCostsAuthenticationPlusTwo() throws Exception {
        statements("warm-up", moderator);
        // A refusal after authorization runs the authentication statements and neither work-queue statement.
        var refused = work.statements(() -> work.raw(moderator, "?period=TODAY", "GET"));
        assertError(refused.response(), 400, "INVALID_REQUEST");
        authentication = refused.statements();
        zero = statements("0 open Orders", moderator);
        assertThat(zero).as("authentication plus the queues and the load statements").isEqualTo(authentication + 2);
        assertThat(statements("0 open Orders, Admin", admin)).isEqualTo(zero);
        var body = work.body(moderator);
        assertThat(WorkQueueTestApi.counts(body).values()).containsOnly(0L);
        assertThat(WorkQueueTestApi.totalPeople(body)).isZero();
    }

    // IT-48-10b: one, fifty and five thousand open Orders in every queue
    @Test
    @Order(2)
    @DisplayName("IT-48-10b 1, 50 and 5,000 open Orders in every queue cost the same, and the body stays under 6 KB")
    void openOrdersInEveryQueueCostTheSame() throws Exception {
        // The first clone builds the template Orders through the API; they stay and count in their queues, so the
        // baseline is read after one bulk round has come and gone.
        bulk(1);
        work.deleteBulkOrders();
        api.database().update("ANALYZE orders");
        try {
            for (int steps : new int[]{1, 50, 5_000}) {
                var base = work.body(moderator);
                bulk(steps);
                api.database().update("ANALYZE orders");
                long count = statements(steps + " open Orders in every queue", moderator);
                assertThat(count).as("%d open Orders in every queue", steps).isEqualTo(zero);
                assertThat(statements(steps + " open Orders, Admin", admin)).isEqualTo(zero);

                var response = work.read(admin);
                var body = WorkQueueTestApi.expectWorkQueues(response);
                assertThat(WorkQueueTestApi.delta(base, body)).as("each queue grows by its clones")
                        .isEqualTo(clones(steps));
                work.expectOracle(body);
                int bytes = response.body().getBytes(StandardCharsets.UTF_8).length;
                System.out.printf("Ticket 48 IT-48-10 body, %d open Orders in every queue: %d bytes%n", steps, bytes);
                assertThat(bytes).as("the body does not grow with the Orders").isLessThan(BODY_LIMIT_BYTES);
                work.deleteBulkOrders();
            }
        } finally {
            work.deleteBulkOrders();
        }
    }

    // IT-48-10c: sixty loaded delivery people
    @Test
    @Order(3)
    @DisplayName("IT-48-10c 60 loaded delivery people cost the same, and the body stays under 6 KB")
    void sixtyLoadedPeopleCostTheSame() throws Exception {
        var base = work.body(moderator);
        WorkQueueTestApi.BulkPeople people = work.bulkDeliveryPeople(60);
        try {
            api.database().update("ANALYZE orders");
            long count = statements("60 delivery people", moderator);
            assertThat(count).isEqualTo(zero);
            assertThat(statements("60 delivery people, Admin", admin)).isEqualTo(zero);

            var response = work.read(moderator);
            var body = WorkQueueTestApi.expectWorkQueues(response);
            assertThat(WorkQueueTestApi.totalPeople(body)).isEqualTo(WorkQueueTestApi.totalPeople(base) + 60);
            assertThat(WorkQueueTestApi.people(body)).as("the cap").hasSize(WorkQueueTestApi.LOAD_LIMIT);
            assertThat(WorkQueueTestApi.count(body, "READY_FOR_DELIVERY"))
                    .isEqualTo(WorkQueueTestApi.count(base, "READY_FOR_DELIVERY") + 60);
            work.expectOracle(body);
            int bytes = response.body().getBytes(StandardCharsets.UTF_8).length;
            System.out.printf("Ticket 48 IT-48-10 body, 60 delivery people: %d bytes%n", bytes);
            assertThat(bytes).as("at the cap").isLessThan(BODY_LIMIT_BYTES);
        } finally {
            work.deleteBulkPeople(people);
        }
    }

    // IT-48-10d: the 100,000 Order volume
    @Test
    @Order(4)
    @DisplayName("IT-48-10d the read and both plans at 100,000 Orders (80,000 Delivered with a collection, 20,000 open)")
    void theLaunchVolumeIsRecordedAsEvidence() throws Exception {
        var base = work.body(moderator);
        bulk(OPEN_STEPS);
        seedDelivered();
        api.database().update("ANALYZE orders");
        api.database().update("ANALYZE cod_collections");
        long total = api.database().single("SELECT count(*) FROM orders", Long.class);
        System.out.printf("Ticket 48 IT-48-10 orders in the schema: %d%n", total);
        assertThat(total).isGreaterThanOrEqualTo(100_000L);

        long started = System.nanoTime();
        long count = statements("100,000 Orders", moderator);
        System.out.printf("Ticket 48 IT-48-10 read at %d Orders: %d ms%n", total,
                (System.nanoTime() - started) / 1_000_000);
        assertThat(count).isEqualTo(zero);

        var body = WorkQueueTestApi.expectWorkQueues(work.read(admin));
        assertThat(WorkQueueTestApi.delta(base, body)).as("the 80,000 Delivered with a collection are in no queue")
                .isEqualTo(clones(OPEN_STEPS));
        assertThat(WorkQueueTestApi.totalPeople(body)).isEqualTo(WorkQueueTestApi.totalPeople(base));
        explain();
    }

    /** The statement count of one accepted read, printed for the pins. */
    private long statements(String label, CatalogTestApi.Actor actor) throws Exception {
        long count = work.statementCount(() -> work.read(actor));
        System.out.printf("Ticket 48 IT-48-10 %s: %d statements%n", label, count);
        return count;
    }

    /** Each queue's growth from {@code steps} rounds of {@link WorkQueueTestApi#bulkOpenOrders} (7 clones per round). */
    private static Map<String, Long> clones(long steps) {
        var growth = new LinkedHashMap<String, Long>();
        for (String name : WorkQueueTestApi.QUEUES) growth.put(name, steps);
        growth.put("CASH_TO_RECORD", 2 * steps);
        return growth;
    }

    /** {@code steps} rounds of the bulk clone in chunks, each statement short of the helper connection's 3 s timeout. */
    private void bulk(int steps) throws Exception {
        for (int done = 0; done < steps; done += CHUNK) work.bulkOpenOrders(Math.min(CHUNK, steps - done));
    }

    /**
     * 80,000 Delivered Orders each with an active collection, by one SQL statement over clones of a real collected
     * Order (new identifiers and Tracking Numbers, placed up to a day apart). They are in no work queue. The connection's
     * read timeout is lifted for the seeding only, as {@code ReportTestApi.seedVolume} does.
     */
    private void seedDelivered() throws Exception {
        String template = stack.collections().collectedOrder(PLAIN, null, moderator, stack.assignee()).id();
        stack.notifications().drain();
        try (var connection = api.database().connect()) {
            connection.setNetworkTimeout(Runnable::run, 0);
            try (var insert = connection.prepareStatement("WITH made AS (INSERT INTO orders SELECT r.* FROM orders o "
                    + "CROSS JOIN generate_series(?, ?) g CROSS JOIN LATERAL jsonb_populate_record(o, "
                    + "jsonb_build_object('id', gen_random_uuid(), 'tracking_number', "
                    + "'MW-' || upper(overlay(lpad(to_hex(g), 8, '0') PLACING '-' FROM 5 FOR 0)), "
                    + "'placement_id', gen_random_uuid(), 'request_fingerprint', " + VOLUME_TAG + ", "
                    + "'placed_at', o.placed_at - (g % 86400) * interval '1 second')) r WHERE o.id = ?::uuid "
                    + "RETURNING id, placed_at, original_total) "
                    + "INSERT INTO cod_collections (id, order_id, amount, collected_at, order_version, recorded_at) "
                    + "SELECT gen_random_uuid(), id, original_total, placed_at, 1, placed_at FROM made")) {
                insert.setObject(1, VOLUME_BASE + 1);
                insert.setObject(2, VOLUME_BASE + DELIVERED);
                insert.setString(3, template);
                insert.executeUpdate();
            }
        }
    }

    /** The plans of both production statements, bound as the repository binds them; printed as evidence only. */
    private void explain() throws Exception {
        var repository = Class.forName("bd.mediwish.order.WorkQueueRepository");
        String queues = text(repository, "QUEUES");
        String load = text(repository, "LOAD");
        try (var entities = api.application().bean(EntityManagerFactory.class).createEntityManager()) {
            print("QUEUES", entities.createNativeQuery("EXPLAIN (ANALYZE, BUFFERS) " + queues)
                    .setParameter("first", 24).setParameter("second", 72).getResultList());
            print("LOAD", entities.createNativeQuery("EXPLAIN (ANALYZE, BUFFERS) " + load)
                    .setParameter("limit", WorkQueueTestApi.LOAD_LIMIT).getResultList());
        }
    }

    private static String text(Class<?> type, String field) throws ReflectiveOperationException {
        var declared = type.getDeclaredField(field);
        declared.setAccessible(true);
        return (String) declared.get(null);
    }

    private static void print(String label, List<?> plan) {
        System.out.println("Ticket 48 IT-48-10 plan of " + label + ":");
        plan.forEach(line -> System.out.println("  " + line));
    }
}
