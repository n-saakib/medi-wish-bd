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
import java.time.Duration;
import java.util.List;
import java.util.TimeZone;

import static bd.mediwish.catalog.MostSoldSeed.placed;
import static bd.mediwish.catalog.MostSoldTestApi.W_END;
import static bd.mediwish.catalog.MostSoldTestApi.W_START;
import static bd.mediwish.catalog.MostSoldTestApi.at;
import static bd.mediwish.catalog.MostSoldTestApi.item;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 49 E2E-49-20 (no SLA, Ticket 59; implementation plan D5, D8, K12) on real PostgreSQL 18: whole-request and
 * whole-run prepared-statement counts, payload size and, as evidence, the plan and time of the production statements at
 * volume. A run costs exactly four statements (lock select, delete, insert-select, run-row update) for 0, 1, 1,000 and
 * 50,000 Order lines; the staff read costs the authentication statements plus exactly two; the public read costs the
 * same for one listed Product as for ten (the count is printed so the first green run can pin it); both bodies hold at
 * most ten items in under 8 KB; reads never run the job; the report and work-queue reads cost what they cost before.
 * At 100,000 Orders (K12; a spread of Delivered, collected Orders inside the window) the {@code EXPLAIN (ANALYZE, BUFFERS)}
 * of {@code MostSoldJob.CALCULATE} and {@code MostSoldRanking.TOP} is printed against {@code socketTimeout=3}, not
 * asserted. Bulk rows are SQL clones of one real Order (new identifiers), so the ranking is still checked by hand.
 * Written test-first.
 */
@Tag("integration")
@Tag("performance")
@DisplayName("E2E-49-20 Most Sold statement counts and payload")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class MostSoldPerformanceIT {
    private static final int RUN_STATEMENTS = 4;
    private static final int STAFF_READ_STATEMENTS = 2;
    private static final int BODY_LIMIT_BYTES = 8 * 1024;

    private TimeZone previousZone;
    private DiscountTestApi api;
    private ReportTestApi.Stack stack;
    private MostSoldTestApi most;
    private CatalogTestApi.Actor customer;
    private CatalogTestApi.Actor moderator;
    private String template;
    private long authentication;
    private long reportBefore;
    private long workQueueBefore;
    private long publicOne;

    @BeforeAll
    void seed() throws Exception {
        MostSoldTestApi.assertClockPin();
        previousZone = TimeZone.getDefault();
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"));
        api = DiscountTestApi.start(3, MovableReportCalendar.class, ControlledNotificationProviders.class);
        stack = ReportTestApi.stack(api);
        most = new MostSoldTestApi(stack);
        moderator = stack.moderator();
        customer = stack.notifications().customer(false).actor();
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

    @Test
    @Order(1)
    @DisplayName("E2E-49-20a a run over no Orders and over one Order costs exactly four statements")
    void aRunCostsFourStatements() throws Exception {
        reportBefore = reportRead();
        workQueueBefore = workQueueRead();
        var empty = most.countedRunAt(at(1));
        assertThat(empty.ran()).isTrue();
        assertThat(empty.statements()).as("0 lines: lock select, delete, insert-select, run-row update")
                .isEqualTo(RUN_STATEMENTS);
        assertThat(most.ranking()).isEmpty();

        template = most.plain();
        most.paid(customer, placed(0), item(template, 3));
        var one = most.countedRunAt(at(2));
        assertThat(one.ran()).isTrue();
        assertThat(one.statements()).as("1 line").isEqualTo(RUN_STATEMENTS);
        assertThat(most.stored(template)).isEqualTo(3);
    }

    @Test
    @Order(2)
    @DisplayName("E2E-49-20b the same four statements for 1,000 and for 50,000 Order lines")
    void theCountDoesNotGrowWithTheLines() throws Exception {
        stack.reports().bulkSales(999, placed(1));
        var thousand = most.countedRunAt(at(3));
        assertThat(thousand.ran()).isTrue();
        assertThat(thousand.statements()).as("1,000 lines").isEqualTo(RUN_STATEMENTS);
        assertThat(most.stored(template)).as("each line carries 3 units").isEqualTo(3_000);

        stack.reports().bulkSales(49_000, placed(1).plus(Duration.ofSeconds(1_000)));
        long started = System.nanoTime();
        var fifty = most.countedRunAt(at(4));
        long millis = (System.nanoTime() - started) / 1_000_000;
        System.out.printf("Ticket 49 E2E-49-20 run over 50,000 Orders: %d ms, %d statements%n", millis, fifty.statements());
        assertThat(fifty.ran()).isTrue();
        assertThat(fifty.statements()).as("50,000 lines").isEqualTo(RUN_STATEMENTS);
        assertThat(most.stored(template)).isEqualTo(150_000);
        assertThat(most.runRow()).isEqualTo(MostSoldTestApi.Run.of(at(4)));
    }

    @Test
    @Order(3)
    @DisplayName("E2E-49-20c the staff read costs the authentication statements plus two, and the public read the same for one Product as for ten")
    void theReadsCostTheSameForOneAndForTen() throws Exception {
        var refused = stack.reports().statements(() -> most.staffResponse(moderator, "?x=1"));
        assertError(refused.response(), 400, "INVALID_REQUEST");
        authentication = refused.statements();

        long staffOne = stack.reports().statementCount(() -> most.staffResponse(moderator, ""));
        publicOne = stack.reports().statementCount(() -> most.publicResponse(null, ""));
        System.out.printf("Ticket 49 E2E-49-20 reads with 1 listed Product: staff %d, public %d statements%n",
                staffOne, publicOne);
        assertThat(staffOne).as("authentication plus RUN and TOP").isEqualTo(authentication + STAFF_READ_STATEMENTS);
        assertThat(publicOne).as("TOP, findAllById, main images and prices (measured 2026-12-19)").isEqualTo(5);

        for (int i = 0; i < 9; i++) {
            most.paid(customer, placed(3 + i), item(most.plain(), 1 + i));
        }
        most.runAt(at(5));
        long staffTen = stack.reports().statementCount(() -> most.staffResponse(moderator, ""));
        long publicTen = stack.reports().statementCount(() -> most.publicResponse(null, ""));
        System.out.printf("Ticket 49 E2E-49-20 reads with 10 listed Products: staff %d, public %d statements%n",
                staffTen, publicTen);
        assertThat(most.staffItems()).hasSize(10);
        assertThat(most.publicRead()).hasSize(10);
        assertThat(staffTen).isEqualTo(staffOne);
        assertThat(publicTen).as("the public read does not grow with the list").isEqualTo(publicOne);
    }

    @Test
    @Order(4)
    @DisplayName("E2E-49-20d both bodies hold at most ten items in under 8 KB")
    void thePayloadIsBounded() throws Exception {
        for (var response : List.of(most.staffResponse(moderator, ""), most.publicResponse(null, ""))) {
            assertThat(response.statusCode()).isEqualTo(200);
            int bytes = response.body().getBytes(StandardCharsets.UTF_8).length;
            System.out.printf("Ticket 49 E2E-49-20 body: %d bytes%n", bytes);
            assertThat(bytes).isLessThan(BODY_LIMIT_BYTES);
        }
        assertThat(most.staffItems()).hasSizeLessThanOrEqualTo(10);
        assertThat(most.publicRead()).hasSizeLessThanOrEqualTo(10);
    }

    @Test
    @Order(5)
    @DisplayName("E2E-49-20e reads never run the job, and the report and work-queue reads cost what they cost before")
    void readsDoNotRunTheJobAndOthersAreUnchanged() throws Exception {
        most.resetDateBefore(at(5));
        var row = most.runRow();
        for (int i = 0; i < 5; i++) {
            most.staffRead();
            most.publicRead();
        }
        assertThat(most.runRow()).as("the reads ran no job, even with the stored date a day behind").isEqualTo(row);

        assertThat(reportRead()).isEqualTo(reportBefore);
        assertThat(workQueueRead()).isEqualTo(workQueueBefore);
    }

    @Test
    @Order(6)
    @DisplayName("E2E-49-20f the plans and times of the run and of the ranking statement at 100,000 Orders are printed as evidence")
    void thePlansAreRecordedAsEvidence() throws Exception {
        // 50,000 Orders so far (20b) plus 50,000 more inside the window: the K12 volume of about 30 days of Delivered Orders
        stack.reports().bulkSales(50_000, placed(1).plus(Duration.ofSeconds(60_000)));
        most.resetDateBefore(at(5));
        explainCalculate();
        explainTop();
    }

    private long reportRead() throws Exception {
        return stack.reports().statementCount(() -> stack.reports().read(moderator, ReportTestApi.period("TODAY")));
    }

    private long workQueueRead() throws Exception {
        return stack.reports().statementCount(() -> api.send("GET", WorkQueueTestApi.ROUTE, moderator, null));
    }

    /** {@code CALCULATE} as the job binds it, run in a transaction that is rolled back after its stored rows are cleared. */
    private void explainCalculate() throws Exception {
        String calculate = (String) constant("bd.mediwish.order.MostSoldJob", "CALCULATE");
        try (var entities = api.application().bean(EntityManagerFactory.class).createEntityManager()) {
            entities.getTransaction().begin();
            try {
                entities.createNativeQuery("DELETE FROM most_sold_products").executeUpdate();
                var plan = entities.createNativeQuery("EXPLAIN (ANALYZE, BUFFERS) " + calculate)
                        .setParameter("start", W_START).setParameter("end", W_END).getResultList();
                System.out.println("Ticket 49 E2E-49-20 plan of CALCULATE over 100,000 Orders (socketTimeout=3):");
                plan.forEach(line -> System.out.println("  " + line));
            } finally {
                entities.getTransaction().rollback();
            }
        }
    }

    /** {@code TOP} with every named parameter replaced by the list size, so the plan is for the production text. */
    private void explainTop() throws Exception {
        String top = ((String) constant("bd.mediwish.catalog.MostSoldRanking", "TOP"))
                .replaceAll("(?<![:\\w]):[A-Za-z]+\\b", String.valueOf(MostSoldTestApi.SIZE));
        try (var entities = api.application().bean(EntityManagerFactory.class).createEntityManager()) {
            var plan = entities.createNativeQuery("EXPLAIN (ANALYZE, BUFFERS) " + top).getResultList();
            System.out.println("Ticket 49 E2E-49-20 plan of TOP:");
            plan.forEach(line -> System.out.println("  " + line));
        }
    }

    private static Object constant(String className, String field) throws Exception {
        var declared = Class.forName(className).getDeclaredField(field);
        declared.setAccessible(true);
        return declared.get(null);
    }
}
