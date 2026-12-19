package bd.mediwish.catalog;

import bd.mediwish.environment.DeploymentEnvironment;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.HashMap;
import java.util.TimeZone;

import static bd.mediwish.catalog.EnvironmentTestApi.assertClaimRefused;
import static bd.mediwish.catalog.EnvironmentTestApi.changesets;
import static bd.mediwish.catalog.EnvironmentTestApi.holdClaimLock;
import static bd.mediwish.catalog.EnvironmentTestApi.identity;
import static bd.mediwish.catalog.EnvironmentTestApi.refusedStart;
import static bd.mediwish.catalog.ReportTestApi.Figures;
import static bd.mediwish.catalog.ReportTestApi.P;
import static bd.mediwish.catalog.ReportTestApi.dhaka;
import static bd.mediwish.catalog.ReportTestApi.week;
import static bd.mediwish.environment.DeploymentEnvironment.PRODUCTION;
import static bd.mediwish.environment.DeploymentEnvironment.TESTING;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 50 IT-50-08 (AC6, K10; @cross-54-50) on real PostgreSQL 18: environment isolation, not a row marker, keeps
 * test activity out of the report. A PRODUCTION instance and a TESTING instance run side by side, each on its own
 * schema with its own report. Activity in TESTING (Orders, a collection, a Refund) never appears in the PRODUCTION
 * report, which is the same before and after it; the TESTING report shows its own activity; and a TESTING application
 * started against the PRODUCTION schema is refused before migration (the Ticket 54 claim), leaves the PRODUCTION report
 * as it was and lets the PRODUCTION instance serve again. Ticket 51 adds one assertion to row a: the CSV export of the
 * same range holds the PRODUCTION activity in the PRODUCTION file and the TESTING activity only in the TESTING file.
 * The report adds no environment column or filter (the changelog
 * tail stays {@code 047-account-closed}); the full misrouted-start matrix stays with {@code IT-54-03}. Written
 * test-first.
 */
@Tag("integration")
@Tag("security")
@DisplayName("IT-50-08 testing activity is not in the production report (@cross-54-50)")
class ReportIsolationIT {
    private TimeZone previousZone;

    @BeforeEach
    void pinZone() {
        previousZone = TimeZone.getDefault();
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"));
        ControlledNotificationProviders.reset();
    }

    @AfterEach
    void restoreZone() {
        TimeZone.setDefault(previousZone);
    }

    /** One simulated instance of an environment with the report fixtures. */
    private record Instance(DeploymentEnvironment environment, DiscountTestApi api, ReportTestApi.Stack stack)
            implements AutoCloseable {
        static Instance start(DeploymentEnvironment environment) throws Exception {
            var api = DiscountTestApi.start(environment, 3, MovableReportCalendar.class,
                    ControlledNotificationProviders.class);
            try {
                return new Instance(environment, api, ReportTestApi.stack(api));
            } catch (Exception failure) {
                api.close();
                throw failure;
            }
        }

        ReportTestApi reports() { return stack.reports(); }

        @Override
        public void close() throws Exception { api.close(); }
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

    @Test
    @DisplayName("IT-50-08a testing activity is absent from the production report and present in the testing one")
    void testingActivityIsNotInTheProductionReport() throws Exception {
        LocalDate mon = week(0);
        LocalDate sun = mon.plusDays(6);
        try (var production = Instance.start(PRODUCTION); var testing = Instance.start(TESTING)) {
            var p = production.reports();
            var t = testing.reports();
            var productionOwn = activity(production, mon, 1);
            var before = p.report(production.stack().moderator(), mon, sun);
            assertThat(before.figures()).as("production holds data of its own").isEqualTo(productionOwn);

            var testingOwn = activity(testing, mon, 3);
            assertThat(testingOwn).as("the testing activity differs").isNotEqualTo(productionOwn);

            // the testing report shows its own activity, to the oracle
            t.expect(testing.stack().moderator(), mon, sun, testingOwn);
            t.expect(testing.stack().admin(), mon, mon, testingOwn.minus(Figures.of(0, "0.00", "0.00", "100.00")));

            // the production report is the same figures before and after, for both roles and for a wider range
            p.expect(production.stack().moderator(), mon, sun, productionOwn);
            p.expect(production.stack().admin(), mon, sun, productionOwn);
            var after = p.report(production.stack().moderator(), mon, sun);
            assertThat(after.sameAs(before)).as("the same body apart from asOf").isTrue();
            p.expect(production.stack().admin(), mon.minusDays(30), sun.plusDays(30), productionOwn);
            assertThat(identity(production.api().database())).containsExactly("production");
            assertThat(identity(testing.api().database())).containsExactly("testing");

            // Ticket 51 IT-51-01g (@cross-54-51): the CSV export follows the same isolation as the JSON report
            assertThat(p.expectExport(production.stack().moderator(), mon, sun).report().figures())
                    .as("the PRODUCTION file holds no TESTING activity").isEqualTo(productionOwn);
            assertThat(t.expectExport(testing.stack().admin(), mon, sun).report().figures())
                    .as("the TESTING file holds its own activity").isEqualTo(testingOwn);
        }
    }

    @Test
    @Tag("recovery")
    @DisplayName("IT-50-08b a testing application started on the production schema is refused and the report is unchanged")
    void aTestingStartOnTheProductionSchemaIsRefused() throws Exception {
        LocalDate mon = week(0);
        LocalDate sun = mon.plusDays(6);
        try (var production = Instance.start(PRODUCTION); var testing = Instance.start(TESTING)) {
            var productionOwn = activity(production, mon, 1);
            activity(testing, mon, 2);
            var p = production.reports();
            var before = p.report(production.stack().moderator(), mon, sun);
            assertThat(before.figures()).isEqualTo(productionOwn);

            var misrouted = new HashMap<>(CatalogTestApi.applicationProperties(
                    production.api().database().applicationProperties(), 3));
            misrouted.put("app.environment", "testing");
            misrouted.put("app.notifications.capture-directory", testing.api().database().captureDirectory().toString());

            var database = production.api().database();
            production.api().application().stop();
            long changesets = changesets(database);
            Throwable refused;
            try (var lock = holdClaimLock(database)) {
                refused = refusedStart(misrouted);
            }
            assertClaimRefused(refused);
            assertThat(changesets(database)).as("no changeset ran").isEqualTo(changesets);
            assertThat(identity(database)).containsExactly("production");

            production.api().application().restart();
            production.api().today(DiscountTestApi.TODAY);
            p.today(ReportTestApi.FUTURE);
            var owner = production.api().actor("MODERATOR");
            var again = p.report(owner, mon, sun);
            assertThat(again.sameAs(before)).as("the production report after the refused start").isTrue();
            assertThat(again.ordersPlaced()).isEqualTo(1);
        }
    }
}
