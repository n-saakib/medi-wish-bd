package bd.mediwish.catalog;

import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.function.Function;

import static bd.mediwish.catalog.AccountClosureTestApi.CLOSING;
import static bd.mediwish.catalog.AccountClosureTestApi.view;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 46 IT-46-06 performance (no cross-story tag in the plan): the statement count of the progress read is constant
 * whatever the number of the Customer's Orders (0, 5 and 50) and that of the request whatever the number of open
 * Orders (1, 5 and 50; Ticket 47: a request with none completes at once, so its count is printed, not compared); the progress read of a Customer
 * costs exactly one statement more than the same read refused for a Moderator (the one open-work count: the
 * authentication and the user read are shared, so the difference is the count and nothing per Order); and every
 * restricted refusal and unchanged read costs the same for an account closed by SQL (the state before Ticket 46, and
 * the same code path) as for one closed through the route. Counts come from Hibernate statistics, which count every
 * prepared statement of the request; the totals and the progress payload size are printed for the record, and the
 * fixed totals of E1 and E2 are pinned in T7 once measured.
 */
@Tag("integration")
@Tag("performance")
@DisplayName("IT-46-06 account closure performance")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class AccountClosurePerformanceIT {
    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private AccountClosureTestApi closure;
    private Statistics statistics;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        closure = new AccountClosureTestApi(checkout);
        statistics = api.application().bean(EntityManagerFactory.class).unwrap(SessionFactory.class).getStatistics();
        statistics.setStatisticsEnabled(true);
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    @BeforeEach
    void resetProviders() { ControlledNotificationProviders.reset(); }

    @AfterEach
    void drain() throws Exception { notifications.drain(); }

    // IT-46-06 a
    @Test
    @DisplayName("IT-46-06 the progress read costs the same statements for 0, 5 and 50 Orders, the request for 1, 5 and 50")
    void statementsDoNotGrowWithTheNumberOfOrders() throws Exception {
        var none = closure.customer();
        var one = customerWithOrders(1);                          // Ticket 47: a request with 0 open Orders completes at once
        var few = customerWithOrders(5);
        var many = customerWithOrders(50);

        // Warm-up on a throwaway Customer: first-use statements (caches, lazy initialisation) are not a growth signal.
        var warm = customerWithOrders(1);
        statements("warm-up progress", 200, () -> closure.progress(warm.actor()));
        statements("warm-up request", 200, () -> closure.request(warm.actor(), warm.password()));

        long progressNone = statements("progress, 0 Orders", 200, () -> closure.progress(none.actor()));
        long progressFew = statements("progress, 5 Orders", 200, () -> closure.progress(few.actor()));
        long progressMany = statements("progress, 50 Orders", 200, () -> closure.progress(many.actor()));
        assertThat(progressFew).as("progress at 5 Orders").isEqualTo(progressNone);
        assertThat(progressMany).as("progress at 50 Orders").isEqualTo(progressNone);

        // Ticket 47: the waiting request is the 46 path, so it keeps the like-for-like pin, now from one open Order.
        long requestOne = statements("request, 1 Order", 200, () -> closure.request(one.actor(), one.password()));
        long requestFew = statements("request, 5 Orders", 200, () -> closure.request(few.actor(), few.password()));
        long requestMany = statements("request, 50 Orders", 200, () -> closure.request(many.actor(), many.password()));
        assertThat(requestFew).as("request at 5 Orders").isEqualTo(requestOne);
        assertThat(requestMany).as("request at 50 Orders").isEqualTo(requestOne);
        // The zero-work request takes the immediate-completion branch (more statements, not comparable): measured and
        // printed for the record only; IT-47-04 pins the completion statement count.
        long requestNone = statements("request, 0 Orders (immediate completion)", 200,
                () -> closure.request(none.actor(), none.password()));
        assertThat(closure.closedState(none.id()).accountState()).isEqualTo(AccountClosureTestApi.CLOSED);

        long closedMany = statements("progress while closing, 50 Orders", 200, () -> closure.progress(many.actor()));
        assertThat(closedMany).isEqualTo(progressMany);

        // Exactly one open-work count statement per progress call: the same read refused for a Moderator (403, after the
        // authentication and the user read, before the count) is cheaper by that one statement, whatever the Orders.
        var moderator = closure.staff("MODERATOR");
        statements("warm-up refused progress", 403, () -> closure.progress(moderator.actor()));
        long refused = statements("progress refused for a Moderator", 403, () -> closure.progress(moderator.actor()));
        assertThat(progressNone - refused).as("one open-work count statement, 0 Orders").isEqualTo(1);
        assertThat(progressMany - refused).as("one open-work count statement, 50 Orders").isEqualTo(1);

        var shown = closure.progress(many.actor());
        view(shown, CLOSING, 50);
        System.out.printf("Ticket 46 IT-46-06 progress payload: %d bytes; statements: progress %d, request %d (0 Orders: %d)%n",
                shown.body().getBytes(StandardCharsets.UTF_8).length, progressNone, requestOne, requestNone);
    }

    // IT-46-06 b
    @Test
    @DisplayName("IT-46-06 restricted refusals and unchanged reads cost the same for a SQL-closed account and one closed through the route")
    void restrictedRoutesCostTheSameEitherWay() throws Exception {
        String product = checkout.product("10.00");
        var lines = List.of(PublicCartQuoteIT.line(product, 1));
        var sql = closure.customer();
        closure.addressCreate(sql.actor(), UUID.randomUUID(), true);
        closure.carts.seedLines(sql.actor(), List.of(product));
        closure.review.plain(sql.actor());              // Ticket 47: one open Order each, so the route account stays closing
        closure.closeBySql(sql.id());
        var route = closure.customer();
        closure.addressCreate(route.actor(), UUID.randomUUID(), true);
        closure.carts.seedLines(route.actor(), List.of(product));
        closure.review.plain(route.actor());
        closure.requested(route);
        var checkoutBody = checkout.body(UUID.randomUUID(), lines);                  // built outside the measured call

        record Probe(String name, int status, Function<AccountClosureTestApi.Session, Callable<HttpResponse<String>>> call) {}
        var probes = List.of(
                new Probe("cart refusal", 409, s -> () -> closure.carts.put(s.actor(), product, 2)),
                new Probe("address create refusal", 409, s -> () -> closure.addressCreate(s.actor(), UUID.randomUUID(), false)),
                new Probe("checkout refusal", 409, s -> () -> checkout.placeAccount(s.actor(), checkoutBody)),
                new Probe("profile read", 200, s -> () -> api.send("GET", "/api/user/me/profile", s.actor(), null)),
                new Probe("address read", 200, s -> () -> api.send("GET", "/api/user/me/addresses", s.actor(), null)),
                new Probe("cart read", 200, s -> () -> closure.carts.get(s.actor())),
                new Probe("history read", 200, s -> () -> checkout.history(s.actor(), "")));
        for (var probe : probes) {
            statements("warm-up " + probe.name(), probe.status(), probe.call().apply(route));
            long viaSql = statements(probe.name() + ", SQL-closed", probe.status(), probe.call().apply(sql));
            long viaRoute = statements(probe.name() + ", closed through the route", probe.status(),
                    probe.call().apply(route));
            assertThat(viaRoute).as("%s: same cost for both closing accounts", probe.name()).isEqualTo(viaSql);
        }
    }

    private AccountClosureTestApi.Session customerWithOrders(int orders) throws Exception {
        var session = closure.customer();
        for (int i = 0; i < orders; i++) closure.review.plain(session.actor());
        return session;
    }

    private long statements(String label, int expectedStatus, Callable<HttpResponse<String>> request) throws Exception {
        statistics.clear();
        long started = System.nanoTime();
        var response = request.call();
        long millis = (System.nanoTime() - started) / 1_000_000;
        assertThat(response.statusCode()).as(label).isEqualTo(expectedStatus);
        long count = statistics.getPrepareStatementCount();
        System.out.printf("Ticket 46 IT-46-06 %s: %d statements, %d ms%n", label, count, millis);
        return count;
    }
}
