package bd.mediwish.catalog;

import bd.mediwish.environment.DeploymentEnvironment;
import org.assertj.core.api.SoftAssertions;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.Map;
import java.util.TimeZone;

import static bd.mediwish.catalog.EnvironmentTestApi.identity;
import static bd.mediwish.catalog.MostSoldSeed.placed;
import static bd.mediwish.catalog.MostSoldTestApi.at;
import static bd.mediwish.catalog.MostSoldTestApi.item;
import static bd.mediwish.catalog.ReportTestApi.Figures;
import static bd.mediwish.catalog.ReportTestApi.P;
import static bd.mediwish.catalog.ReportTestApi.dhaka;
import static bd.mediwish.catalog.ReportTestApi.week;
import static bd.mediwish.environment.DeploymentEnvironment.PRODUCTION;
import static bd.mediwish.environment.DeploymentEnvironment.TESTING;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 48 IT-48-09, Ticket 49 E2E-49-19, Ticket 50 IT-50-08a and Ticket 51 IT-51-01g (@cross-54-48, @cross-54-49,
 * @cross-54-50, @cross-54-51) on real PostgreSQL 18: environment isolation, not a row marker, keeps test activity out of
 * the work queues, the report, its file and the Most Sold ranking. A PRODUCTION instance and a TESTING instance run side
 * by side, each on its own schema. Activity in TESTING never appears in PRODUCTION, and TESTING shows its own (positive
 * control). A TESTING start on the PRODUCTION schema is {@code EnvironmentIsolationIT}.
 */
@Tag("integration")
@Tag("security")
@DisplayName("IT-48-09, E2E-49-19 and IT-50-08 testing activity is not in production (@cross-54-48, @cross-54-49, "
        + "@cross-54-50)")
class ReportIsolationIT {
    private TimeZone previousZone;

    @BeforeEach
    void pinZone() {
        MostSoldTestApi.assertClockPin();
        previousZone = TimeZone.getDefault();
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"));
        ControlledNotificationProviders.reset();
    }

    @AfterEach
    void restoreZone() {
        TimeZone.setDefault(previousZone);
    }

    /** One simulated instance of an environment with the work-queue, report and Most Sold helpers. */
    private record Instance(DeploymentEnvironment environment, DiscountTestApi api, WorkQueueTestApi.Stack queues,
                            ReportTestApi.Stack stack, MostSoldTestApi most) implements AutoCloseable {
        static Instance start(DeploymentEnvironment environment) throws Exception {
            var api = DiscountTestApi.start(environment, 3, MovableReportCalendar.class,
                    ControlledNotificationProviders.class);
            try {
                var queues = WorkQueueTestApi.stack(api);
                var stack = ReportTestApi.stack(api);
                return new Instance(environment, api, queues, stack, new MostSoldTestApi(stack));
            } catch (Exception failure) {
                api.close();
                throw failure;
            }
        }

        ReportTestApi reports() { return stack.reports(); }

        @Override
        public void close() throws Exception { api.close(); }
    }

    @Test
    @DisplayName("IT-48-09, E2E-49-19a, IT-50-08a and IT-51-01g testing activity is absent from production's queues, "
            + "report, file and ranking, and present in testing's")
    void testingActivityIsNotInTheProductionReport() throws Exception {
        try (var production = Instance.start(PRODUCTION); var testing = Instance.start(TESTING)) {
            workQueues(production, testing);        // first: it needs an empty production store
            var groups = new SoftAssertions();
            groups.assertThatCode(() -> reportAndFile(production, testing)).as("report and file")
                    .doesNotThrowAnyException();
            groups.assertThatCode(() -> ranking(production, testing)).as("ranking").doesNotThrowAnyException();
            groups.assertThatCode(() -> identities(production, testing)).as("identity").doesNotThrowAnyException();
            groups.assertAll();
        }
    }

    private static void workQueues(Instance production, Instance testing) throws Exception {
        var p = production.queues().work();
        var t = testing.queues().work();
        var productionModerator = production.queues().moderator();
        var testingModerator = testing.queues().moderator();

        // a fresh production schema answers the C3 body: ten empty queues and no delivery people
        var before = p.verified(productionModerator, production.queues().admin());
        assertThat(WorkQueueTestApi.counts(before).values()).as("work queues: production starts empty").containsOnly(0L);
        assertThat(WorkQueueTestApi.people(before)).isEmpty();
        assertThat(WorkQueueTestApi.totalPeople(before)).isZero();
        assertThat(WorkQueueTestApi.counts(t.body(testingModerator)).values()).as("work queues: testing starts empty")
                .containsOnly(0L);

        // queued Orders in TESTING: Placed, Review (flagged), Confirmed, and a Ready Order for a loaded person
        var customer = testing.queues().notifications().customer(false).actor();
        testing.queues().review().plain(customer);
        testing.queues().review().flagged(null);
        testing.queues().dispatch().confirmed(DispatchTestApi.Kind.PLAIN, customer, testingModerator);
        var d1 = testing.queues().dispatch().deliveryPerson();
        testing.queues().dispatch().readyOrder(DispatchTestApi.Kind.PLAIN, null, testingModerator, d1);

        // TESTING shows its own activity (positive control), to the oracle and to the lists
        var seen = t.verified(testingModerator, testing.queues().admin());
        assertThat(WorkQueueTestApi.count(seen, "PLACED")).isEqualTo(2);
        assertThat(WorkQueueTestApi.count(seen, "REVIEW")).isEqualTo(1);
        assertThat(WorkQueueTestApi.count(seen, "CONFIRMED")).isEqualTo(1);
        assertThat(WorkQueueTestApi.count(seen, "READY_FOR_DELIVERY")).isEqualTo(1);
        assertThat(WorkQueueTestApi.person(seen, d1.username())).containsEntry("ready", 1).containsEntry("out", 0);

        // PRODUCTION is the same body before and after, for both roles
        var after = p.verified(productionModerator, production.queues().admin());
        assertThat(WorkQueueTestApi.withoutAsOf(after)).as("work queues: the same body apart from asOf")
                .isEqualTo(WorkQueueTestApi.withoutAsOf(before));
        assertThat(WorkQueueTestApi.counts(after).values()).containsOnly(0L);
        assertThat(WorkQueueTestApi.person(after, d1.username())).isNull();
    }

    /** {@code orders} Orders placed, delivered and collected on {@code day}, and one Refund on the next day. */
    private static Figures activity(Instance instance, LocalDate day, int orders) throws Exception {
        var reports = instance.reports();
        var customer = instance.stack().notifications().customer(false).actor();
        BigDecimal original = BigDecimal.ZERO;
        BigDecimal collected = BigDecimal.ZERO;
        BigDecimal refunded = BigDecimal.ZERO;
        for (int i = 0; i < orders; i++) {
            var order = reports.collectedP(customer, dhaka(day, 9 + i, 0), dhaka(day, 12 + i, 0), dhaka(day, 14 + i, 0));
            original = original.add(reports.originalTotal(order.id()));
            collected = collected.add(new BigDecimal(P));
            if (i == 0) {
                reports.refund(order, "100.00", day.plusDays(1));
                refunded = new BigDecimal("100.00");
            }
        }
        return new Figures(orders, original, collected, refunded);
    }

    private static void reportAndFile(Instance production, Instance testing) throws Exception {
        LocalDate mon = week(0);
        LocalDate sun = mon.plusDays(6);
        var p = production.reports();
        var t = testing.reports();
        var productionOwn = activity(production, mon, 1);
        var before = p.report(production.stack().moderator(), mon, sun);
        assertThat(before.figures()).as("production holds data of its own").isEqualTo(productionOwn);

        var testingOwn = activity(testing, mon, 3);
        assertThat(testingOwn).as("the testing activity differs").isNotEqualTo(productionOwn);

        // the testing report and file show their own activity, to the oracle
        for (var actor : new CatalogTestApi.Actor[] {testing.stack().moderator(), testing.stack().admin()}) {
            t.expect(actor, mon, sun, testingOwn);
            assertThat(t.expectExport(actor, mon, sun).report().figures()).as("the TESTING file").isEqualTo(testingOwn);
        }
        t.expect(testing.stack().admin(), mon, mon, testingOwn.minus(Figures.of(0, "0.00", "0.00", "100.00")));

        // the production report and file hold the production activity only, for both roles and for a wider range
        for (var actor : new CatalogTestApi.Actor[] {production.stack().moderator(), production.stack().admin()}) {
            for (var days : new LocalDate[][] {{mon, sun}, {mon.minusDays(30), sun.plusDays(30)}}) {
                p.expect(actor, days[0], days[1], productionOwn);
                assertThat(p.expectExport(actor, days[0], days[1]).report().figures())
                        .as("the PRODUCTION file holds no TESTING activity").isEqualTo(productionOwn);
            }
        }
        assertThat(p.report(production.stack().moderator(), mon, sun).sameAs(before)).as("the same body apart from asOf")
                .isTrue();
    }

    private static void ranking(Instance production, Instance testing) throws Exception {
        var p = production.most();
        var t = testing.most();
        var pCustomer = production.stack().notifications().customer(false).actor();
        var tCustomer = testing.stack().notifications().customer(false).actor();

        String own = p.plain();
        p.paid(pCustomer, placed(0), item(own, 2));
        p.runAt(at(1));
        var productionRanking = p.ranking();
        assertThat(productionRanking).as("production holds data of its own").containsOnly(Map.entry(own, 2L));

        String first = t.plain();
        String second = t.plain();
        t.paid(tCustomer, placed(0), item(first, 9));
        t.paid(tCustomer, placed(1), item(second, 4));
        t.runAt(at(1));
        assertThat(t.ranking()).as("the testing ranking shows its own sales (positive control)")
                .containsOnly(Map.entry(first, 9L), Map.entry(second, 4L));
        assertThat(MostSoldTestApi.ids(t.publicRead())).containsExactly(first, second);
        assertThat(MostSoldTestApi.productIds(t.staffItems())).containsExactly(first, second);

        // production, for both reads and the stored rows, is its own sale only
        assertThat(p.ranking()).containsExactlyEntriesOf(productionRanking);
        assertThat(MostSoldTestApi.ids(p.publicRead())).containsExactly(own);
        assertThat(MostSoldTestApi.productIds(p.staffItems())).containsExactly(own);

        // more testing sales and another testing run change nothing in production
        t.paid(tCustomer, placed(2), item(second, 8));
        t.runAt(at(2));
        assertThat(t.ranking()).containsOnly(Map.entry(second, 12L), Map.entry(first, 9L));
        assertThat(p.ranking()).containsExactlyEntriesOf(productionRanking);
        assertThat(p.runRow()).isEqualTo(MostSoldTestApi.Run.of(at(1)));
        assertThat(MostSoldTestApi.ids(p.publicRead())).containsExactly(own);
    }

    private static void identities(Instance production, Instance testing) throws Exception {
        assertThat(identity(production.api().database())).containsExactly("production");
        assertThat(identity(testing.api().database())).containsExactly("testing");
        // no environment column or marker on the Most Sold tables
        for (var instance : new Instance[] {production, testing}) {
            assertThat(instance.api().database().single("SELECT count(*) FROM information_schema.columns "
                    + "WHERE table_schema = ? AND table_name IN ('most_sold_runs', 'most_sold_products') "
                    + "AND column_name ILIKE '%environment%'", Long.class, instance.api().database().schema()))
                    .isZero();
        }
    }
}
