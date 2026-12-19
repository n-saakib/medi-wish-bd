package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.TimeUnit;

import static bd.mediwish.catalog.AccountClosureTestApi.CLOSED;
import static bd.mediwish.catalog.AccountClosureTestApi.CLOSING;
import static bd.mediwish.catalog.AccountClosureTestApi.view;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 47 IT-47-05 rows i1, i2 and j (@cross-35-47 @cross-36-47): the scheduled trigger of {@code ClosureSweep}.
 * Every other class runs with the sweep off ({@code TestDatabase}) and drives passes with {@code runClosurePass()};
 * this class owns its schema and application because {@code TestApplication.restart(Map)} keeps the changed properties
 * for good, and turns the sweep on only for the restarts below. Each test restarts with {@code
 * app.closure.sweep-enabled=false} in a {@code finally}, so a failing test leaves no running sweep behind.
 *
 * <p>No row here calls {@code runOnce()} where it proves the schedule (i1, i2); the passes are the scheduled ones, and
 * the tests poll with {@code awaitClosed} (15 s). The bean and its blockers are fetched again after every restart,
 * because a restart builds a new application context.
 *
 * <p>Resolved ambiguity (row j): the control account is completed by an explicit {@code runOnce()} <em>before</em>
 * the waiting account exists, so the waiting account is proved to be left alone by the disabled schedule and
 * completed by the next explicit pass (the positive control that a pass can complete in this application).
 */
@Tag("integration")
@Tag("recovery")
@DisplayName("IT-47-05 scheduled completion sweep (@cross-35-47 @cross-36-47)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class AccountClosureCompletionSweepIT {
    private static final String ENABLED = "app.closure.sweep-enabled";
    private static final String INTERVAL = "app.closure.sweep-interval";
    private static final String AUTH_REQUIRED = "AUTHENTICATION_REQUIRED";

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

    // IT-47-05 i1
    @Test
    @DisplayName("IT-47-05 i1 the start-up pass completes the account that was waiting before the restart; a closed account is untouched")
    void theStartUpPassCompletesAWaitingAccount() throws Exception {
        var waiting = waiting();
        var closed = closure.customer();
        seedData(closed.actor());
        closure.closedView(closure.request(closed.actor(), closed.password()), closed.id());
        var closedBefore = closure.closedState(closed.id());
        var closedData = closure.removedData(closed.id());
        assertThat(closure.closedState(waiting.id()).accountState()).isEqualTo(CLOSING);
        assertThat(closure.completionAudits(waiting.id())).isZero();

        try {
            // One hour between passes: only the pass at start-up (no initial delay) can complete the account in time.
            closure.restart(Map.of(ENABLED, "true", INTERVAL, "PT1H"));

            closure.awaitClosed(waiting.id());

            closure.assertRemoved(waiting.id());
            assertThat(closure.completionAudits(waiting.id())).as("one audit row").isOne();
            assertThat(closure.sessionReasons(waiting.id())).containsOnly("account-closed");
            assertThat(closure.closedState(closed.id())).as("the closed account is unchanged").isEqualTo(closedBefore);
            assertThat(closure.removedData(closed.id())).isEqualTo(closedData);
            assertThat(closure.completionAudits(closed.id())).as("one audit row").isOne();
            assertError(closure.progress(closed.actor()), 401, AUTH_REQUIRED);
            assertError(closure.progress(waiting.s1().actor()), 401, AUTH_REQUIRED);
            assertError(closure.refresh(waiting.s2()), 401, AUTH_REQUIRED);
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
            seedData(k.actor());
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

    // IT-47-05 j
    @Test
    @DisplayName("IT-47-05 j with the sweep disabled and a short interval nothing runs by itself; an explicit pass still completes")
    void aDisabledSweepNeverRuns() throws Exception {
        try {
            closure.restart(Map.of(ENABLED, "false", INTERVAL, "PT0.2S"));

            // Positive control first: an explicit pass completes a waiting account in this very application.
            var control = waiting();
            closure.runClosurePass();
            assertThat(closure.closedState(control.id()).accountState()).isEqualTo(CLOSED);
            closure.assertRemoved(control.id());
            assertThat(closure.completionAudits(control.id())).isOne();

            var waiting = waiting();
            TimeUnit.SECONDS.sleep(3);                                 // fifteen intervals of 0.2 s

            assertThat(closure.closedState(waiting.id()).accountState()).isEqualTo(CLOSING);
            assertThat(closure.removedData(waiting.id())).as("nothing removed by a schedule that is off")
                    .isEqualTo(waiting.data());
            assertThat(closure.completionAudits(waiting.id())).isZero();
            view(closure.progress(waiting.s1().actor()), CLOSING, 0);

            closure.runClosurePass();

            assertThat(closure.closedState(waiting.id()).accountState()).isEqualTo(CLOSED);
            closure.assertRemoved(waiting.id());
            assertThat(closure.completionAudits(waiting.id())).isOne();
        } finally {
            closure.restart(Map.of(ENABLED, "false"));
        }
    }

    // ---- fixtures ----

    private record Waiting(AccountClosureTestApi.Session s1, AccountClosureTestApi.Session s2,
                           AccountClosureTestApi.RemovedData data) {
        UUID id() { return s1.id(); }
    }

    /** A Customer with nothing open, set closing by SQL, with two addresses, a cart line and two sessions. */
    private Waiting waiting() throws Exception {
        var s1 = closure.customer();
        var s2 = closure.signIn(s1.account());
        seedData(s1.actor());
        closure.closeBySql(s1.id());
        var data = closure.removedData(s1.id());
        assertThat(data.addresses()).as("fixture: addresses").isEqualTo(2);
        assertThat(data.cartLines()).as("fixture: cart").isOne();
        assertThat(data.cartMerges()).as("fixture: cart merge").isOne();
        assertThat(data.activeSessions()).as("fixture: sessions").isEqualTo(2);
        return new Waiting(s1, s2, data);
    }

    private void seedData(CatalogTestApi.Actor k) throws Exception {
        for (int i = 0; i < 2; i++) {
            assertThat(closure.addressCreate(k, UUID.randomUUID(), i == 0).statusCode()).as("saved address")
                    .isEqualTo(201);
        }
        String product = checkout.product("21.00");
        assertThat(closure.carts.merge(k, UUID.randomUUID(), List.of(PublicCartQuoteIT.line(product, 1))).statusCode())
                .as("cart merge (a cart_merges row to remove)").isEqualTo(200);
        closure.carts.seedLines(k, List.of(product));
    }
}
