package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.sql.SQLException;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;

import static bd.mediwish.catalog.AccountClosureTestApi.ACTIVE;
import static bd.mediwish.catalog.AccountClosureTestApi.view;
import static bd.mediwish.catalog.ClosureRetentionClassification.Treatment.DELETED;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 47 IT-47-10 rows a to c ({@code @cross-08-47}): completion keeps exactly the evidence the specification
 * requires, and nothing else about the User.
 *
 * <ul>
 * <li><b>a</b> The test-scope {@link ClosureRetentionClassification} equals the schema's catalog: every column that
 * references {@code users(id)} ({@code pg_constraint}) plus every {@code *user_id} column without such a reference
 * ({@code information_schema.columns}) is classified, and every classified column exists. The comparison itself is
 * proved to bite on a synthetic unclassified column and a synthetic classified-but-missing one. The {@code DELETED}
 * entries equal the four {@code ClosureDataRemoval} tables plus the current-password attempt table.</li>
 * <li><b>b</b> (also IT-47-01 b, IT-47-06 another Customer, IT-47-09 d) A Customer with every kind of retained Order
 * (collected, refunded, cancelled, returned, a rejected request) with outbox and notification delivery rows completes
 * in the request: history does not keep the account open, the retained evidence is byte-identical to the read before,
 * only the users row, the deleted rows, the sessions and one audit row differ, the Ticket 50 report for the Asia/Dhaka
 * day is unchanged, and a bystander Customer's rows, session and refresh are untouched.</li>
 * <li><b>c</b> Former staff: Moderator P records a collection and decides a refund, Admin A demotes P to Customer, P
 * requests closure with nothing open and completes at once: P keeps its username (a role change targets the account)
 * and loses every other profile field, Moderator M's staff detail of the Order still names P as the collector and the
 * decider, P cannot sign in, and a Customer-only K in the same run is pseudonymised ({@code closed:<32 hex>}).</li>
 * </ul>
 * Every Order is built before the closure request.
 */
@Tag("integration")
@Tag("regression")
@DisplayName("IT-47-10 account closure retention (@cross-08-47)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class AccountClosureCompletionRetentionIT {
    private static final Set<String> REMOVAL_TABLES = Set.of("saved_address_changes.user_id", "saved_addresses.user_id",
            "cart_lines.user_id", "cart_merges.user_id", "current_password_attempt_limits.user_id");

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

    // IT-47-10 a
    @Test
    @DisplayName("IT-47-10 a every column that points at a User is classified, and every classified column exists")
    void theClassificationEqualsTheCatalog() throws Exception {
        var catalog = catalogColumns();
        var classified = ClosureRetentionClassification.columns();
        assertThat(catalog).as("the catalog is read (a vacuous empty comparison proves nothing)")
                .contains("orders.customer_user_id", "user_sessions.user_id", "cod_collections.actor_user_id");
        assertThat(missing(catalog, classified))
                .as("columns that reference users(id) and are not classified in ClosureRetentionClassification").isEmpty();
        assertThat(missing(classified, catalog))
                .as("classified columns the schema does not have").isEmpty();

        // The comparison bites: a column added by a later ticket, and a classified column that was dropped.
        var added = new TreeSet<>(catalog);
        added.add("synthetic_table.owner_user_id");
        assertThat(missing(added, classified)).containsExactly("synthetic_table.owner_user_id");
        var dropped = new TreeSet<>(classified);
        dropped.add("synthetic_table.dropped_user_id");
        assertThat(missing(dropped, catalog)).containsExactly("synthetic_table.dropped_user_id");

        assertThat(ClosureRetentionClassification.columns(DELETED))
                .as("DELETED is the four ClosureDataRemoval tables and the attempt-limit table")
                .isEqualTo(new TreeSet<>(REMOVAL_TABLES));
        for (String column : classified) {
            assertThat(ClosureRetentionClassification.treatment(column)).as(column).isNotNull();
        }
    }

    // IT-47-10 b
    @Test
    @Tag("contract")
    @Tag("security")
    @DisplayName("IT-47-10 b, IT-47-01 b, IT-47-09 d completion keeps every retained Order, outbox and delivery row byte "
            + "for byte, the day's report and another Customer (@cross-11-47 @cross-12-47 @cross-24-47 @cross-46-47)")
    void completionKeepsTheEvidenceByteForByte() throws Exception {
        RefundTestApi.withinDhakaDay(this::completionKeepsTheEvidenceOf);
    }

    private void completionKeepsTheEvidenceOf(LocalDate today) throws Exception {
        var bystander = closure.customer();
        closure.review.plain(bystander.actor());
        var bystanderBefore = closure.fingerprint(bystander.id());

        var h = closure.historyFixture();                           // collected, cancelled, collected with REJECTED request
        var k = h.k();
        for (var saved : h.cartProducts()) closure.carts.delete(k, saved);   // an account Order must match the saved cart
        var refunded = closure.refunds.pendingRequest(k, closure.moderator, closure.d1);
        closure.resolveRefund(refunded);                             // collected, then refunded (COMPLETED)
        var returned = closure.outcomes.failedOrder(DispatchTestApi.Kind.PLAIN, k, closure.moderator, closure.d1);
        assertThat(closure.outcomes.returned(closure.moderator, returned.id(), closure.review.version(returned.id()))
                .statusCode()).as("returned").isEqualTo(200);
        closure.carts.seedLines(k, h.cartProducts());                // the saved cart is back, to be removed by completion
        notifications.runOnce(NotificationTestApi.t0());            // delivery rows for the Orders' events

        long outbox = closure.outbox(h.id());
        assertThat(outbox).as("outbox rows exist to retain").isPositive();
        assertThat(deliveries(h.id())).as("delivery rows exist to retain").isPositive();
        var evidence = closure.retainedEvidence(h.id());
        var orderSide = closure.orderSide(h.id());
        long auditsBefore = closure.auditTotal(h.id());
        assertThat(closure.activeSessions(h.id())).as("K has sessions to revoke").isGreaterThanOrEqualTo(2);
        assertThat(closure.orderCount(h.id())).isEqualTo(5);
        var removable = closure.removedData(h.id());
        assertThat(removable.addresses()).isEqualTo(3);
        assertThat(removable.cartLines()).isEqualTo(2);
        assertThat(removable.cartMerges()).as("a cart_merges row exists").isOne();
        var report = report(today);
        assertThat(report.ordersPlaced()).as("K's Orders are in the day's figures").isGreaterThanOrEqualTo(5);
        assertThat(report.collected().signum()).isPositive();

        var answer = closure.request(k, h.s1().password());
        assertThat(answer.statusCode()).as("nothing is open: completion is immediate").isEqualTo(200);
        closure.closedView(answer, h.id());

        assertThat(closure.retainedEvidence(h.id())).as("retained evidence is byte-identical").isEqualTo(evidence);
        assertThat(closure.orderSide(h.id())).as("the Order side is unchanged").isEqualTo(orderSide);
        assertThat(closure.outbox(h.id())).as("no outbox row added or removed").isEqualTo(outbox);
        assertThat(closure.orderCount(h.id())).as("orders.customer_user_id still points at K").isEqualTo(5);
        closure.assertRemoved(h.id());
        assertThat(closure.activeSessions(h.id())).as("sessions revoked").isZero();
        assertThat(closure.sessionReasons(h.id())).containsOnly("account-closed");
        assertThat(closure.completionAudits(h.id())).as("one ACCOUNT_CLOSED audit row").isOne();
        assertThat(closure.auditTotal(h.id())).as("and no other audit row").isEqualTo(auditsBefore + 1);
        var after = report(today);
        assertThat(after.figures()).as("the day's report is unchanged").isEqualTo(report.figures());
        assertThat(after.netCollections()).isEqualByComparingTo(report.netCollections());

        assertThat(closure.fingerprint(bystander.id())).as("another Customer is untouched").isEqualTo(bystanderBefore);
        view(closure.progress(bystander.actor()), ACTIVE, 1);
        assertThat(api.send("GET", "/api/user/me/profile", bystander.actor(), null).statusCode()).isEqualTo(200);
        assertThat(api.send("GET", "/api/user/me/addresses", bystander.actor(), null).statusCode()).isEqualTo(200);
        var refreshed = closure.refreshed(bystander);                        // a 200 refresh with a rotated cookie
        view(closure.progress(refreshed.actor()), ACTIVE, 1);
        assertThat(closure.closureState(bystander.id()))
                .isEqualTo(new AccountClosureTestApi.ClosureState(ACTIVE, null));
        assertThat(closure.activeSessions(bystander.id())).isPositive();
    }

    private ReportTestApi.Report report(LocalDate today) throws Exception {
        return ReportTestApi.expectReport(api.send("GET", ReportTestApi.ROUTE + ReportTestApi.range(today, today),
                closure.moderator, null));
    }

    // IT-47-10 c
    @Test
    @DisplayName("IT-47-10 c a demoted Moderator keeps its username and stays named on the Orders it handled")
    void formerStaffStaysNamedOnTheEvidence() throws Exception {
        var p = closure.formerStaff("MODERATOR");
        var customer = closure.customer();
        var pending = closure.refunds.pendingRequest(customer.actor(), p.session(), closure.d1);   // P collects
        String amount = CodCollectionTestApi.text(pending.paid());
        closure.refunds.approved(p.session(), pending.id(), amount);                                 // P decides
        closure.refunds.recordedRefund(closure.admin(), pending.id(), amount, null);                 // A records

        var other = closure.customer();                                                              // Customer-only K
        var otherOrder = closure.review.plain(other.actor());
        assertThat(closure.cancels.customerCancel(other.actor(), otherOrder.id()).statusCode()).isEqualTo(200);

        var before = staffView(pending.id());
        assertThat(before.collectors()).containsExactly(p.username());
        assertThat(before.deciders()).containsExactly(p.username());

        var demoted = closure.demote(p);                                                             // A demotes P
        assertThat(closure.audits(demoted.id(), "ACCOUNT_CLOSED")).isZero();
        var answer = closure.request(demoted.actor(), demoted.password());
        assertThat(answer.statusCode()).as("P has nothing open: immediate completion").isEqualTo(200);
        closure.closedView(answer, p.id());
        closure.assertRemovedKeepingUsername(p.id(), p.username());
        assertThat(closure.closedState(p.id()).accountState()).isEqualTo(AccountClosureTestApi.CLOSED);

        var after = staffView(pending.id());
        assertThat(after.collectors()).as("M's staff detail still names P as the collector")
                .containsExactly(p.username());
        assertThat(after.deciders()).as("and as the decider").containsExactly(p.username());
        assertThat(after.payment()).as("the payment block is unchanged by P's completion")
                .isEqualTo(before.payment());

        assertError(api.application().send("POST", "/api/auth/login", Map.of("Content-Type", "application/json"),
                PublicCartQuoteIT.encode(Map.of("identifier", p.username(), "password", demoted.password()))),
                401, "AUTHENTICATION_FAILED");                                          // P cannot sign in

        // A Customer-only K in the same run is pseudonymised, in contrast.
        var otherAnswer = closure.request(other.actor(), other.password());
        assertThat(otherAnswer.statusCode()).isEqualTo(200);
        closure.closedView(otherAnswer, other.id());
        closure.assertRemoved(other.id());
        assertThat(closure.removedData(other.id()).username())
                .isEqualTo(AccountClosureTestApi.closedUsername(other.id()));
        assertThat(AccountClosureTestApi.CLOSED_USERNAME.matcher(closure.removedData(other.id()).username()).matches())
                .isTrue();
    }

    // ---- reads ----

    /** What M's staff detail shows about who collected and who decided. */
    private record StaffView(Map<String, Object> payment, List<Object> collectors, List<Object> deciders) {}

    @SuppressWarnings("unchecked")
    private StaffView staffView(String orderId) throws Exception {
        var payment = (Map<String, Object>) closure.refunds.staffDetail(closure.moderator, orderId).get("payment");
        var collections = (List<Map<String, Object>>) payment.get("collections");
        var refunds = (List<Map<String, Object>>) payment.get("refunds");
        return new StaffView(payment, collections.stream().map(entry -> entry.get("actor")).toList(),
                refunds.stream().map(entry -> entry.get("decidedBy")).toList());
    }

    private long deliveries(java.util.UUID userId) throws SQLException {
        return api.database().single("SELECT count(*) FROM notification_deliveries d WHERE d.outbox_event_id IN "
                + "(SELECT id FROM outbox_events WHERE order_id IN (SELECT id FROM orders WHERE customer_user_id = ?))",
                Long.class, userId);
    }

    /** Elements of {@code left} that are not in {@code right}. */
    private static Set<String> missing(Set<String> left, Set<String> right) {
        var result = new TreeSet<>(left);
        result.removeAll(right);
        return result;
    }

    /**
     * Every {@code table.column} of the schema that references {@code users(id)} by a foreign key, plus every column
     * named {@code *user_id} of a base table (whether or not it has a foreign key).
     */
    private Set<String> catalogColumns() throws SQLException {
        var database = api.database();
        String schema = database.schema();
        var columns = new TreeSet<String>(database.query(
                "SELECT cl.relname || '.' || a.attname FROM pg_constraint c "
                        + "JOIN pg_class cl ON cl.oid = c.conrelid JOIN pg_namespace n ON n.oid = cl.relnamespace "
                        + "JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey) "
                        + "WHERE c.contype = 'f' AND n.nspname = ? AND c.confrelid = ?::regclass",
                row -> row.getString(1), schema, schema + ".users"));
        columns.addAll(database.query("SELECT c.table_name || '.' || c.column_name FROM information_schema.columns c "
                + "JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name "
                + "WHERE c.table_schema = ? AND t.table_type = 'BASE TABLE' AND c.column_name LIKE '%user\\_id'",
                row -> row.getString(1), schema));
        return columns;
    }
}
