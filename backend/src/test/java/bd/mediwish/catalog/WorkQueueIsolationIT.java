package bd.mediwish.catalog;

import bd.mediwish.environment.DeploymentEnvironment;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;

import java.util.TimeZone;

import static bd.mediwish.catalog.EnvironmentTestApi.identity;
import static bd.mediwish.environment.DeploymentEnvironment.PRODUCTION;
import static bd.mediwish.environment.DeploymentEnvironment.TESTING;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 48 IT-48-09 (T54; @cross-54-48) on real PostgreSQL 18: environment isolation, not a row marker, keeps test
 * activity out of the work queues. A PRODUCTION instance and a TESTING instance run side by side, each on its own schema
 * with its own dashboard. Queued Orders made in TESTING (Placed, Review, Confirmed, Ready with a loaded delivery person)
 * never appear in PRODUCTION's body, which is the C3 body of a fresh schema before and after; TESTING's body shows them
 * (positive control). The work queues add no environment column or filter. Written test-first.
 */
@Tag("integration")
@Tag("security")
@DisplayName("IT-48-09 testing activity is not in the production work queues (@cross-54-48)")
class WorkQueueIsolationIT {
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

    /** One simulated instance of an environment with the work-queue fixtures (modelled on the Report isolation IT). */
    private record Instance(DeploymentEnvironment environment, DiscountTestApi api, WorkQueueTestApi.Stack stack)
            implements AutoCloseable {
        static Instance start(DeploymentEnvironment environment) throws Exception {
            var api = DiscountTestApi.start(environment, 3, ControlledNotificationProviders.class);
            try {
                return new Instance(environment, api, WorkQueueTestApi.stack(api));
            } catch (Exception failure) {
                api.close();
                throw failure;
            }
        }

        WorkQueueTestApi work() { return stack.work(); }

        @Override
        public void close() throws Exception { api.close(); }
    }

    @Test
    @DisplayName("IT-48-09 queued Orders of a TESTING instance are absent from PRODUCTION's work queues and present in TESTING's")
    void testingActivityIsNotInTheProductionWorkQueues() throws Exception {
        try (var production = Instance.start(PRODUCTION); var testing = Instance.start(TESTING)) {
            var p = production.work();
            var t = testing.work();
            var productionModerator = production.stack().moderator();
            var testingModerator = testing.stack().moderator();

            // a fresh production schema answers the C3 body: ten empty queues and no delivery people
            var before = p.verified(productionModerator, production.stack().admin());
            assertThat(WorkQueueTestApi.counts(before).values()).as("production starts empty").containsOnly(0L);
            assertThat(WorkQueueTestApi.people(before)).isEmpty();
            assertThat(WorkQueueTestApi.totalPeople(before)).isZero();
            var emptyTesting = t.body(testingModerator);
            assertThat(WorkQueueTestApi.counts(emptyTesting).values()).as("testing starts empty").containsOnly(0L);

            // queued Orders in TESTING: Placed, Review (flagged), Confirmed, and a Ready Order for a loaded person
            var customer = testing.stack().notifications().customer(false).actor();
            var placed = testing.stack().review().plain(customer);
            var flagged = testing.stack().review().flagged(null);
            var confirmed = testing.stack().dispatch().confirmed(DispatchTestApi.Kind.PLAIN, customer, testingModerator);
            var d1 = testing.stack().dispatch().deliveryPerson();
            var ready = testing.stack().dispatch().readyOrder(DispatchTestApi.Kind.PLAIN, null, testingModerator, d1);

            // TESTING shows its own activity (positive control), to the oracle and to the lists
            var seen = t.verified(testingModerator, testing.stack().admin());
            assertThat(WorkQueueTestApi.count(seen, "PLACED")).isEqualTo(2);
            assertThat(WorkQueueTestApi.count(seen, "REVIEW")).isEqualTo(1);
            assertThat(WorkQueueTestApi.count(seen, "CONFIRMED")).isEqualTo(1);
            assertThat(WorkQueueTestApi.count(seen, "READY_FOR_DELIVERY")).isEqualTo(1);
            assertThat(WorkQueueTestApi.person(seen, d1.username())).containsEntry("ready", 1).containsEntry("out", 0);

            // PRODUCTION is the same body before and after, for both roles
            var after = p.verified(productionModerator, production.stack().admin());
            assertThat(WorkQueueTestApi.withoutAsOf(after)).as("the same body apart from asOf")
                    .isEqualTo(WorkQueueTestApi.withoutAsOf(before));
            assertThat(WorkQueueTestApi.counts(after).values()).containsOnly(0L);
            assertThat(WorkQueueTestApi.person(after, d1.username())).isNull();
            assertThat(identity(production.api().database())).containsExactly("production");
            assertThat(identity(testing.api().database())).containsExactly("testing");

            // close the TESTING fixture by the section 4 paths
            t.closeOut(ready.order(), d1);
            t.closeOut(confirmed);
            t.closeOut(flagged);
            t.closeOut(placed);
            assertThat(WorkQueueTestApi.counts(t.body(testingModerator)).values()).as("testing closed out")
                    .containsOnly(0L);
        }
    }
}
