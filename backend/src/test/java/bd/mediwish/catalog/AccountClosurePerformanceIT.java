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
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.atomic.AtomicInteger;

import static bd.mediwish.catalog.AccountClosureTestApi.CLOSED;
import static bd.mediwish.catalog.AccountClosureTestApi.CLOSING;
import static bd.mediwish.catalog.AccountClosureTestApi.view;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Account closure performance (Ticket 46 IT-46-06 a, Ticket 47 IT-47-07 a and b; no SLA: Ticket 59 owns load).
 * Statement counts come from Hibernate statistics, which count every prepared statement of a request or pass, and the
 * totals are printed for the record.
 *
 * <ul>
 * <li>The progress read and the waiting request cost the same statements whatever the number of the Customer's Orders
 * (progress at 0, 1, 5 and 50; the request at 1, 5 and 50 open Orders), and the progress read of a Customer costs
 * exactly one statement more than the same read refused for a Moderator: the one open-work count.</li>
 * <li>The immediate branch of {@code POST /api/user/me/closure} and a single-account sweep pass cost the same statements
 * for 0, 5 and 50 retained Orders (cancelled, so the open count is 0) and 3 saved addresses, and for 1 address against
 * 3 at 0 Orders: no per-Order and no per-address statement. The same holds for the accounts that waited with 1, 5 and 50
 * Orders once those are cancelled.</li>
 * <li>One pass over N = 1, 10 and 250 waiting accounts (250 is above the page size of 100): every account is completed
 * in that one pass, and the cost is linear with a constant per account. Before each measured pass the test asserts that
 * the schema's waiting accounts are exactly the N fixture accounts. The per-account cost is the <i>difference</i> of two
 * passes over the difference of N (1 to 10: one page each, so no page query differs). The page queries are then
 * derived: the 10 to 250 difference minus 240 accounts at that cost is the candidate-query cost of the two extra pages,
 * so it must be at most one statement per extra page (zero if the query is not a Hibernate-prepared statement). The
 * production candidate query is not identifiable in Hibernate statistics, so the derived value is the assertion. Known
 * limit: a page size below 100 that is counted folds into the per-account cost and cannot be told apart by statement
 * counts alone; the page size constant is pinned by the sweep unit test, not here.</li>
 * </ul>
 * Fixture accounts of the pass over many are inserted by SQL (a Customer row, its role, one saved address and change row,
 * an attempt row): a completion reads only those rows and registering 261 accounts through Argon2 adds no information.
 * Each test leaves no waiting account behind, because JUnit method order is not fixed.
 */
@Tag("integration")
@Tag("performance")
@DisplayName("IT-46-06, IT-47-07 account closure performance")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class AccountClosurePerformanceIT {
    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private AccountClosureTestApi closure;
    private Statistics statistics;
    private final AtomicInteger serial = new AtomicInteger(10_000_000);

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

    // IT-46-06 a; IT-47-07 a
    @Test
    @DisplayName("IT-46-06 a, IT-47-07 a progress, request, immediate completion and pass cost the same statements for few "
            + "and many Orders and addresses")
    void statementsDoNotGrowWithTheNumberOfOrders() throws Exception {
        // Warm-up on throwaway Customers: first-use statements (caches, lazy initialisation) are not a growth signal.
        var warm = customerWithOrders(1);
        statements("warm-up progress", 200, () -> closure.progress(warm.session().actor()));
        statements("warm-up request", 200, () -> closure.request(warm.session().actor(), warm.session().password()));
        resolve(warm);
        passOver("warm-up pass after resolution", Set.of(warm.session().id()));
        immediate("warm-up E1", retained(1));
        sweep("warm-up pass", retained(1));

        var none = closure.customer();
        long progressNone = statements("progress, 0 Orders", 200, () -> closure.progress(none.actor()));

        // Exactly one open-work count statement per progress call: the same read refused for a Moderator (403, after the
        // authentication and the user read, before the count) is cheaper by that one statement, whatever the Orders.
        var moderator = closure.staff("MODERATOR");
        statements("warm-up refused progress", 403, () -> closure.progress(moderator.actor()));
        long refused = statements("progress refused for a Moderator", 403, () -> closure.progress(moderator.actor()));
        assertThat(progressNone - refused).as("one open-work count statement, 0 Orders").isEqualTo(1);

        // One account at a time: measured while active and closing, then resolved and closed by a counted pass, so no
        // other account waits during that pass.
        var requests = new LinkedHashMap<Integer, Long>();
        var passes = new LinkedHashMap<Integer, Long>();
        for (int orders : List.of(1, 5, 50)) {
            var k = customerWithOrders(orders);
            var session = k.session();
            assertThat(statements("progress, " + orders + " Orders", 200, () -> closure.progress(session.actor())))
                    .as("progress at %d Orders", orders).isEqualTo(progressNone);
            // Ticket 47: the waiting request is the 46 path, so it keeps the like-for-like pin, from one open Order.
            requests.put(orders, statements("request, " + orders + " Orders", 200,
                    () -> closure.request(session.actor(), session.password())));
            assertThat(statements("progress while closing, " + orders + " Orders", 200,
                    () -> closure.progress(session.actor()))).as("progress while closing at %d Orders", orders)
                    .isEqualTo(progressNone);
            var shown = closure.progress(session.actor());
            view(shown, CLOSING, orders);
            System.out.printf("account closure progress payload, %d Orders: %d bytes%n", orders,
                    shown.body().getBytes(StandardCharsets.UTF_8).length);
            resolve(k);
            passes.put(orders, passOver("pass after resolution, " + orders + " Orders", Set.of(session.id())));
        }
        assertThat(requests.get(5)).as("request at 5 Orders").isEqualTo(requests.get(1));
        assertThat(requests.get(50)).as("request at 50 Orders").isEqualTo(requests.get(1));

        // The zero-work request takes the immediate-completion branch: more statements than the waiting request.
        long e1None = immediate("E1 immediate, 0 Orders", retained(0));
        long e1Few = immediate("E1 immediate, 5 Orders", retained(5));
        long e1Many = immediate("E1 immediate, 50 Orders", retained(50));
        assertThat(e1Few).as("E1 at 5 Orders").isEqualTo(e1None);
        assertThat(e1Many).as("E1 at 50 Orders").isEqualTo(e1None);

        long passNone = sweep("one-account pass, 0 Orders", retained(0));
        long passFew = sweep("one-account pass, 5 Orders", retained(5));
        long passMany = sweep("one-account pass, 50 Orders", retained(50));
        assertThat(passFew).as("pass at 5 Orders").isEqualTo(passNone);
        assertThat(passMany).as("pass at 50 Orders").isEqualTo(passNone);
        passes.forEach((orders, count) -> assertThat(count).as("pass after resolution at %d Orders", orders)
                .isEqualTo(passNone));

        // The address count varies at a fixed Order count: a statement per saved address would show here.
        long e1OneAddress = immediate("E1 immediate, 0 Orders, 1 address", retained(0, 1));
        assertThat(e1OneAddress).as("E1 at 1 address").isEqualTo(e1None);
        long passOneAddress = sweep("one-account pass, 0 Orders, 1 address", retained(0, 1));
        assertThat(passOneAddress).as("pass at 1 address").isEqualTo(passNone);
        System.out.printf("account closure: request %d, E1 immediate %d statements, one-account pass %d%n",
                requests.get(1), e1None, passNone);
    }

    // IT-47-07 b
    @Test
    @DisplayName("IT-47-07 b one pass over 1, 10 and 250 waiting accounts completes them all at a constant cost per account")
    void aSinglePassCompletesEveryWaitingAccountAtAConstantCostEach() throws Exception {
        closure.runClosurePass();                                        // clears what is left to complete
        assertThat(waiting()).as("this test counts passes: no other account may wait").isEmpty();
        passOver("warm-up pass", seedWaiting(1));                        // first-use statements are not measured

        long s1 = passOver("pass over 1 account", seedWaiting(1));
        long s10 = passOver("pass over 10 accounts", seedWaiting(10));
        long s250 = passOver("pass over 250 accounts", seedWaiting(250));

        assertThat((s10 - s1) % 9).as("1 to 10 accounts differ by whole accounts (one page each)").isZero();
        long perAccount = (s10 - s1) / 9;
        assertThat(perAccount).as("statements per completed account").isPositive();
        long extraPages = 2;                                            // 250 accounts are 3 pages, 10 are 1 page
        long pageQueries = s250 - s10 - 240 * perAccount;
        // One statement per extra page when the candidate query is a Hibernate-prepared statement, none otherwise: any
        // other value means the pages are not 100 accounts wide or a page does extra work.
        assertThat(pageQueries).as("candidate-query statements of the extra pages (one each, or none counted)")
                .isIn(0L, extraPages);
        System.out.printf("Ticket 47 IT-47-07 b: %d per account, %d candidate statements for %d extra pages "
                + "(totals %d, %d, %d)%n", perAccount, pageQueries, extraPages, s1, s10, s250);
    }

    // ---- measured steps ----

    /** E1 on an account with nothing open: the immediate branch; asserts the closed answer. */
    private long immediate(String label, AccountClosureTestApi.Session k) throws Exception {
        long count = statements(label, 200, () -> closure.request(k.actor(), k.password()));
        assertThat(closure.closedState(k.id()).accountState()).as(label).isEqualTo(CLOSED);
        return count;
    }

    /** A single-account pass over a SQL-closing account (the only waiting account); asserts it completes. */
    private long sweep(String label, AccountClosureTestApi.Session k) throws Exception {
        closure.closeBySql(k.id());
        assertThat(waiting()).as("%s: exactly the fixture account waits", label).containsExactly(k.id());
        long count = passStatements(label);
        assertThat(closure.closedState(k.id()).accountState()).as(label).isEqualTo(CLOSED);
        assertThat(waiting()).isEmpty();
        return count;
    }

    /**
     * One measured pass over exactly the {@code expected} waiting accounts: asserts the schema's waiting set before the
     * pass, that every one of them is {@code CLOSED} after it (one pass, no second run) and that none waits any more.
     */
    private long passOver(String label, Set<UUID> expected) throws Exception {
        assertThat(waiting()).as("%s: the waiting accounts are exactly the %d fixture accounts", label, expected.size())
                .isEqualTo(expected);
        long count = passStatements(label);
        for (UUID id : expected) {
            assertThat(closure.closedState(id).accountState()).as("%s: %s", label, id).isEqualTo(CLOSED);
        }
        assertThat(waiting()).as("%s: nothing left waiting", label).isEmpty();
        return count;
    }

    private long passStatements(String label) {
        statistics.clear();
        long started = System.nanoTime();
        closure.runClosurePass();
        long millis = (System.nanoTime() - started) / 1_000_000;
        long count = statistics.getPrepareStatementCount();
        System.out.printf("account closure %s: %d statements, %d ms%n", label, count, millis);
        return count;
    }

    private long statements(String label, int expectedStatus, Callable<HttpResponse<String>> request) throws Exception {
        statistics.clear();
        long started = System.nanoTime();
        var response = request.call();
        long millis = (System.nanoTime() - started) / 1_000_000;
        assertThat(response.statusCode()).as(label).isEqualTo(expectedStatus);
        long count = statistics.getPrepareStatementCount();
        System.out.printf("account closure %s: %d statements, %d ms%n", label, count, millis);
        return count;
    }

    // ---- fixtures ----

    /** A Customer with {@code orders} Cancelled Orders (count 0, history kept) and three saved addresses. */
    private AccountClosureTestApi.Session retained(int orders) throws Exception { return retained(orders, 3); }

    private AccountClosureTestApi.Session retained(int orders, int addresses) throws Exception {
        var k = withAddresses(addresses);
        for (int i = 0; i < orders; i++) {
            var placed = closure.review.plain(k.actor());
            assertThat(closure.cancels.customerCancel(k.actor(), placed.id()).statusCode()).as("cancel").isEqualTo(200);
        }
        return k;
    }

    private Set<UUID> waiting() throws SQLException {
        return new LinkedHashSet<>(api.database().query("SELECT id FROM users WHERE account_state = 'CLOSURE_REQUESTED' "
                + "ORDER BY id", row -> row.getObject(1, UUID.class)));
    }

    private Set<UUID> seedWaiting(int count) throws SQLException {
        var ids = new LinkedHashSet<UUID>();
        for (int i = 0; i < count; i++) ids.add(seedOne());
        return ids;
    }

    /** A closing Customer with nothing open, one saved address with its change row and a current-password attempt row. */
    private UUID seedOne() throws SQLException {
        var database = api.database();
        UUID id = UUID.randomUUID();
        String mobile = "018" + serial.incrementAndGet();
        database.update("WITH u AS (INSERT INTO users(id, username, mobile, password_hash, created_at, account_state, "
                + "closure_requested_at) VALUES (?, ?, ?, 'synthetic-verifier', now(), 'CLOSURE_REQUESTED', now()) "
                + "RETURNING id) INSERT INTO user_roles(user_id, role) SELECT id, 'CUSTOMER' FROM u",
                id, "perf47_" + id.toString().replace("-", "").substring(0, 20), mobile);
        database.update("INSERT INTO saved_addresses(user_id, id, label, recipient_name, mobile, address_line, city, "
                + "is_default, version, created_at, updated_at) VALUES (?, ?, 'Home', 'Synthetic Recipient', "
                + "'01700000009', 'House 1', 'City', true, 0, now(), now())", id, UUID.randomUUID());
        database.update("INSERT INTO saved_address_changes(id, user_id, changed_at) VALUES (?, ?, now())",
                UUID.randomUUID(), id);
        database.update("INSERT INTO current_password_attempt_limits(user_id, window_started_at, attempts) "
                + "VALUES (?, now(), 1)", id);
        return id;
    }

    /** A Customer with {@code orders} open Orders and three saved addresses. */
    private Ordered customerWithOrders(int orders) throws Exception {
        var session = withAddresses(3);
        var placed = new ArrayList<String>();
        for (int i = 0; i < orders; i++) placed.add(closure.review.plain(session.actor()).id());
        return new Ordered(session, placed);
    }

    private record Ordered(AccountClosureTestApi.Session session, List<String> orders) {}

    private void resolve(Ordered k) throws Exception {
        for (String order : k.orders()) {
            assertThat(closure.cancels.customerCancel(k.session().actor(), order).statusCode()).as("cancel")
                    .isEqualTo(200);
        }
    }

    private AccountClosureTestApi.Session withAddresses(int addresses) throws Exception {
        var k = closure.customer();
        for (int i = 0; i < addresses; i++) {
            assertThat(closure.addressCreate(k.actor(), UUID.randomUUID(), i == 0).statusCode()).isEqualTo(201);
        }
        return k;
    }
}
