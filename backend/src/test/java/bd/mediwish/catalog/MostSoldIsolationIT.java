package bd.mediwish.catalog;

import bd.mediwish.environment.DeploymentEnvironment;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;

import java.util.Map;
import java.util.TimeZone;

import static bd.mediwish.catalog.EnvironmentTestApi.identity;
import static bd.mediwish.catalog.MostSoldSeed.placed;
import static bd.mediwish.catalog.MostSoldTestApi.at;
import static bd.mediwish.catalog.MostSoldTestApi.item;
import static bd.mediwish.environment.DeploymentEnvironment.PRODUCTION;
import static bd.mediwish.environment.DeploymentEnvironment.TESTING;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 49 E2E-49-19 (AC6; @cross-54-49) on real PostgreSQL 18: environment isolation, not a row marker, keeps test
 * sales out of the ranking. A PRODUCTION instance and a TESTING instance run side by side, each on its own schema with
 * its own Most Sold tables. Sales in TESTING never appear in the PRODUCTION ranking or in either of its reads, before
 * or after another TESTING run; the TESTING ranking shows its own sales (positive control); and the Most Sold tables
 * carry no environment column. Written test-first.
 */
@Tag("integration")
@Tag("security")
@DisplayName("E2E-49-19 testing sales are not in the production ranking (@cross-54-49)")
class MostSoldIsolationIT {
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

    /** One simulated instance of an environment with the Most Sold fixtures. */
    private record Instance(DeploymentEnvironment environment, DiscountTestApi api, ReportTestApi.Stack stack,
                            MostSoldTestApi most) implements AutoCloseable {
        static Instance start(DeploymentEnvironment environment) throws Exception {
            var api = DiscountTestApi.start(environment, 3, MovableReportCalendar.class,
                    ControlledNotificationProviders.class);
            try {
                var stack = ReportTestApi.stack(api);
                return new Instance(environment, api, stack, new MostSoldTestApi(stack));
            } catch (Exception failure) {
                api.close();
                throw failure;
            }
        }

        @Override
        public void close() throws Exception { api.close(); }
    }

    @Test
    @DisplayName("E2E-49-19a testing sales are absent from the production ranking and reads, and present in the testing ones")
    void testingSalesAreNotInTheProductionRanking() throws Exception {
        try (var production = Instance.start(PRODUCTION); var testing = Instance.start(TESTING)) {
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
            assertThat(identity(production.api().database())).containsExactly("production");
            assertThat(identity(testing.api().database())).containsExactly("testing");

            // no environment column or marker on the Most Sold tables
            for (var instance : new Instance[]{production, testing}) {
                assertThat(instance.api().database().single("SELECT count(*) FROM information_schema.columns "
                        + "WHERE table_schema = ? AND table_name IN ('most_sold_runs', 'most_sold_products') "
                        + "AND column_name ILIKE '%environment%'", Long.class, instance.api().database().schema()))
                        .isZero();
            }
        }
    }
}
