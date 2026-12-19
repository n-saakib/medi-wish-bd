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
import java.sql.SQLException;
import java.util.LinkedHashSet;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.atomic.AtomicInteger;

import static bd.mediwish.catalog.AccountClosureTestApi.CLOSED;
import static bd.mediwish.catalog.AccountClosureTestApi.CLOSING;
import static bd.mediwish.catalog.AccountClosureTestApi.view;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 47 IT-47-07 performance (no SLA: Ticket 59 owns load). Statement counts come from Hibernate statistics, as in
 * IT-46-06, and the totals are printed for the record (T7 pins them once measured).
 *
 * <ul>
 * <li><b>a</b> The immediate branch of {@code POST /api/user/me/closure} and a single-account sweep pass cost the same
 * statements for a Customer with 0, 5 and 50 retained Orders (all Cancelled, so the open count is 0) and 3 addresses,
 * and for 1 address against 3 at 0 Orders: one open-work count, and no per-Order or per-address statement.</li>
 * <li><b>b</b> One pass over N = 1, 10 and 250 waiting accounts (250 is above the page size of 100): every account is
 * completed in that one pass, and the cost is linear with a constant per account. Before each measured pass the test
 * asserts that the schema's waiting accounts are exactly the N fixture accounts. The per-account cost is the
 * <i>difference</i> of two passes over the difference of N (1 to 10: one page each, so no page query differs). The page
 * queries are then derived: the 10 to 250 difference minus 240 accounts at that cost is the candidate-query cost of the
 * two extra pages, so it must be at most one statement per extra page (zero if the query is not a Hibernate-prepared
 * statement). The plan asks to "assert the page-query count separately"; the production candidate query is not
 * identifiable in Hibernate statistics, so the derived value is the assertion (decision recorded here). Known limit:
 * a page size below 100 that is counted folds into the per-account cost and cannot be told apart by statement counts
 * alone; the page size constant is pinned by the sweep unit test, not here.</li>
 * <li><b>c</b> E1 and E2 answers for a waiting account keep their Ticket 46 payload: the three 46 keys in order, and
 * E2 byte for byte the E1 text (the size of the 46 view; no key was added for waiting accounts).</li>
 * </ul>
 * Fixture accounts of b are inserted by SQL (a Customer row, its role, one saved address and change row, an attempt
 * row): a completion reads only those rows and registering 261 accounts through Argon2 adds no information. Rows that
 * leave waiting accounts behind (c) complete them again, and every test starts with a pass that clears strays, because
 * JUnit method order is not fixed.
 */
@Tag("integration")
@Tag("performance")
@DisplayName("IT-47-07 account closure completion performance")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class AccountClosureCompletionPerformanceIT {
    private static final int PAGE = 100;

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
    void clearStrays() throws Exception {
        ControlledNotificationProviders.reset();
        closure.runClosurePass();
        assertThat(waiting()).as("no waiting account is left by another test").isEmpty();
    }

    @AfterEach
    void drain() throws Exception { notifications.drain(); }

    // IT-47-07 a
    @Test
    @DisplayName("IT-47-07 a completion costs the same statements for 0, 5 and 50 retained Orders and 3 addresses")
    void completionStatementsDoNotGrowWithOrdersOrAddresses() throws Exception {
        // Warm-up on throwaway Customers: first-use statements are not a growth signal.
        var warmRoute = retained(1);
        immediate("warm-up E1", warmRoute);
        var warmSweep = retained(1);
        sweep("warm-up pass", warmSweep);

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

        // The address count varies at a fixed Order count: a statement per saved address would show here.
        long e1OneAddress = immediate("E1 immediate, 0 Orders, 1 address", retained(0, 1));
        assertThat(e1OneAddress).as("E1 at 1 address").isEqualTo(e1None);
        long passOneAddress = sweep("one-account pass, 0 Orders, 1 address", retained(0, 1));
        assertThat(passOneAddress).as("pass at 1 address").isEqualTo(passNone);
        System.out.printf("Ticket 47 IT-47-07 a: E1 immediate %d statements, one-account pass %d%n", e1None, passNone);
    }

    // IT-47-07 b
    @Test
    @DisplayName("IT-47-07 b one pass over 1, 10 and 250 waiting accounts completes them all at a constant cost per account")
    void aSinglePassCompletesEveryWaitingAccountAtAConstantCostEach() throws Exception {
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

    // IT-47-07 c
    @Test
    @DisplayName("IT-47-07 c the E1 and E2 answers of a waiting account keep the Ticket 46 size")
    void waitingAnswersKeepTheirTicket46Size() throws Exception {
        var k = closure.customer();
        var open = closure.review.plain(k.actor());
        var shown = closure.request(k.actor(), k.password());
        var requested = view(shown, CLOSING, 1);
        assertThat(requested.keySet()).as("E1 for a waiting account keeps the 46 keys")
                .containsExactlyElementsOf(AccountClosureTestApi.VIEW_KEYS);
        assertThat(closure.progress(k.actor()).body()).as("E2 answers with the E1 text, byte for byte")
                .isEqualTo(shown.body());
        assertThat(closure.closedState(k.id()).closedAt()).isNull();

        // The row leaves a waiting account behind: finish it, so no other test sees a stray waiting account.
        assertThat(closure.cancels.customerCancel(k.actor(), open.id()).statusCode()).isEqualTo(200);
        closure.runClosurePass();
        assertThat(closure.closedState(k.id()).accountState()).isEqualTo(CLOSED);
        assertThat(waiting()).isEmpty();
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
        System.out.printf("Ticket 47 IT-47-07 %s: %d statements, %d ms%n", label, count, millis);
        return count;
    }

    private long statements(String label, int expectedStatus, Callable<HttpResponse<String>> request) throws Exception {
        statistics.clear();
        long started = System.nanoTime();
        var response = request.call();
        long millis = (System.nanoTime() - started) / 1_000_000;
        assertThat(response.statusCode()).as(label).isEqualTo(expectedStatus);
        long count = statistics.getPrepareStatementCount();
        System.out.printf("Ticket 47 IT-47-07 %s: %d statements, %d ms%n", label, count, millis);
        return count;
    }

    // ---- fixtures ----

    /** A Customer with {@code orders} Cancelled Orders (count 0, history kept) and three saved addresses. */
    private AccountClosureTestApi.Session retained(int orders) throws Exception { return retained(orders, 3); }

    private AccountClosureTestApi.Session retained(int orders, int addresses) throws Exception {
        var k = closure.customer();
        for (int i = 0; i < orders; i++) {
            var placed = closure.review.plain(k.actor());
            assertThat(closure.cancels.customerCancel(k.actor(), placed.id()).statusCode()).as("cancel").isEqualTo(200);
        }
        for (int i = 0; i < addresses; i++) {
            assertThat(closure.addressCreate(k.actor(), UUID.randomUUID(), i == 0).statusCode()).isEqualTo(201);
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
}
