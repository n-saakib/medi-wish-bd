package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.util.Map;
import java.util.concurrent.TimeUnit;

import static bd.mediwish.catalog.AccountClosureTestApi.CLOSED;
import static bd.mediwish.catalog.AccountClosureTestApi.CLOSING;
import static bd.mediwish.catalog.AccountClosureTestApi.requestedAt;
import static bd.mediwish.catalog.AccountClosureTestApi.view;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * The scheduled trigger of {@code ClosureSweep} and what a restart keeps (Ticket 46 IT-46-03 h, Ticket 47 IT-47-05 rows
 * i1, i2 and j; @cross-35-47 @cross-36-47). Every other class runs with the sweep off ({@code TestDatabase}) and drives
 * passes with {@code runClosurePass()}; this class owns its schema and application because
 * {@code TestApplication.restart(Map)} keeps the changed properties for good, and turns the sweep on only for the
 * restarts below. Each test restarts with {@code app.closure.sweep-enabled=false} in a {@code finally}, so a failing
 * test leaves no running sweep behind.
 *
 * <p>The only explicit pass here is the interrupted one, made while the schedule is off; where a test proves the
 * schedule, the passes are the scheduled ones and the test polls with {@code awaitClosed} (15 s). The bean is fetched
 * again after every restart, because a restart builds a new application context.
 */
@Tag("integration")
@Tag("recovery")
@DisplayName("IT-47-05 scheduled completion sweep and restart (@cross-35-47 @cross-36-47)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class AccountClosureCompletionSweepIT {
    private static final String ENABLED = "app.closure.sweep-enabled";
    private static final String INTERVAL = "app.closure.sweep-interval";
    private static final String AUTH_REQUIRED = "AUTHENTICATION_REQUIRED";
    private static final String CLOSING_CODE = "ACCOUNT_CLOSING";

    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private AccountClosureTestApi closure;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        closure = new AccountClosureTestApi(checkout);
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    @BeforeEach
    void resetProviders() { ControlledNotificationProviders.reset(); }

    @AfterEach
    void drain() throws Exception { notifications.drain(); }

    // IT-46-03 h; IT-47-05 i1, j
    @Test
    @DisplayName("IT-46-03 h, IT-47-05 i1 j a restart keeps a waiting account; a disabled sweep never runs; the start-up pass "
            + "completes the account with nothing open, once, and leaves closed ones alone")
    void aRestartKeepsWaitingAccountsAndTheStartUpPassCompletesThem() throws Exception {
        // A waits with two open Orders (by the route), B has nothing open (closing by SQL), C is closed.
        var a = closure.closingFixture();
        var requested = closure.requested(a.s1());
        var state = closure.closureState(a.id());
        assertThat(state.closureRequestedAt()).isEqualTo(requestedAt(requested));
        var aReasons = closure.sessionReasons(a.id());
        long aSessions = closure.activeSessions(a.id());
        var c = closure.customer();
        closure.seedData(c.actor());
        closure.closedView(closure.request(c.actor(), c.password()), c.id());
        var cState = closure.closedState(c.id());
        var cData = closure.removedData(c.id());
        var b = closure.waiting();

        try {
            closure.restart(Map.of(ENABLED, "false", INTERVAL, "PT0.2S"));
            TimeUnit.SECONDS.sleep(3);                                 // fifteen intervals of 0.2 s

            assertThat(closure.closureState(a.id())).isEqualTo(state);
            assertThat(closure.sessionReasons(a.id())).isEqualTo(aReasons);
            assertThat(closure.activeSessions(a.id())).isEqualTo(aSessions);
            var refreshed = closure.refreshed(a.s2());
            var read = view(closure.progress(refreshed.actor()), CLOSING, 2);
            assertThat(requestedAt(read)).isEqualTo(state.closureRequestedAt());
            assertError(closure.editName(refreshed.actor()), 409, CLOSING_CODE);
            assertError(closure.request(refreshed.actor(), a.s1().password()), 409, CLOSING_CODE);
            assertThat(closure.closedState(b.id()).accountState()).isEqualTo(CLOSING);
            assertThat(closure.removedData(b.id())).as("nothing removed by a schedule that is off").isEqualTo(b.data());
            assertThat(closure.completionAudits(b.id())).isZero();
            view(closure.progress(b.s1().actor()), CLOSING, 0);

            // as("interrupted pass"): a pass fails at commit on B only; the fresh account D is completed.
            var d = closure.waiting();
            try (var ignored = notifications.withFailingUpdateTrigger("users", b.id())) {
                closure.runClosurePass();
            }
            assertThat(closure.closedState(d.id()).accountState()).as("interrupted pass: D").isEqualTo(CLOSED);
            closure.assertRemoved(d.id());
            assertThat(closure.closedState(b.id()).accountState()).as("interrupted pass: B").isEqualTo(CLOSING);
            assertThat(closure.removedData(b.id())).as("interrupted pass: B has everything").isEqualTo(b.data());
            assertThat(closure.sessionReasons(b.id())).isEqualTo(b.reasons());
            assertThat(closure.completionAudits(b.id())).isZero();
            var dState = closure.closedState(d.id());
            var dData = closure.removedData(d.id());

            // One hour between passes: only the pass at start-up (no initial delay) can complete B in time.
            closure.restart(Map.of(ENABLED, "true", INTERVAL, "PT1H"));

            closure.awaitClosed(b.id());

            closure.assertRemoved(b.id());
            assertThat(closure.completionAudits(b.id())).as("one audit row").isOne();
            assertThat(closure.sessionReasons(b.id())).containsOnly("account-closed");
            assertThat(closure.closedState(c.id())).as("the closed account is unchanged").isEqualTo(cState);
            assertThat(closure.removedData(c.id())).isEqualTo(cData);
            assertThat(closure.completionAudits(c.id())).as("one audit row").isOne();
            assertThat(closure.closedState(d.id())).isEqualTo(dState);
            assertThat(closure.removedData(d.id())).isEqualTo(dData);
            assertThat(closure.completionAudits(d.id())).as("one audit row").isOne();
            assertError(closure.progress(c.actor()), 401, AUTH_REQUIRED);
            assertError(closure.progress(b.s1().actor()), 401, AUTH_REQUIRED);
            assertError(closure.refresh(b.s2()), 401, AUTH_REQUIRED);
            assertThat(closure.closureState(a.id())).as("A still waits").isEqualTo(state);
            assertThat(closure.completionAudits(a.id())).isZero();
        } finally {
            closure.restart(Map.of(ENABLED, "false"));
        }
        // Positive control of the restart itself: the restarted application serves a normal sign-in.
        assertThat(closure.customer().actor().token()).isNotBlank();
    }

    // IT-47-05 i2
    @Test
    @DisplayName("IT-47-05 i2 with a short interval, an account whose last open item is resolved after the start is completed by the schedule")
    void theScheduleCompletesAnAccountResolvedAfterTheStart() throws Exception {
        try {
            closure.restart(Map.of(ENABLED, "true", INTERVAL, "PT0.2S"));

            var k = closure.customer();
            var s2 = closure.signIn(k.account());
            var order = closure.review.plain(k.actor());
            closure.seedData(k.actor());
            view(closure.request(k.actor(), k.password()), CLOSING, 1);
            assertThat(closure.closedState(k.id()).accountState()).as("an open Order keeps it waiting")
                    .isEqualTo(CLOSING);
            assertThat(closure.cancels.customerCancel(s2.actor(), order.id()).statusCode()).isEqualTo(200);

            closure.awaitClosed(k.id());

            closure.assertRemoved(k.id());
            assertThat(closure.completionAudits(k.id())).as("one audit row").isOne();
            assertError(closure.progress(k.actor()), 401, AUTH_REQUIRED);
            assertError(closure.progress(s2.actor()), 401, AUTH_REQUIRED);
            assertThat(closure.cancels.storedStatus(order.id())).as("the evidence stays")
                    .isEqualTo(CancellationTestApi.CANCELLED);
        } finally {
            closure.restart(Map.of(ENABLED, "false"));
        }
    }

}
