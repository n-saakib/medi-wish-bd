package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.math.BigDecimal;
import java.sql.SQLException;
import java.util.List;
import java.util.regex.Pattern;

import static bd.mediwish.catalog.CodCollectionTestApi.NOTE;
import static bd.mediwish.catalog.CodCollectionTestApi.NOT_COLLECTED;
import static bd.mediwish.catalog.CodCollectionTestApi.REASON;
import static bd.mediwish.catalog.CodCollectionTestApi.expectPayment;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Ticket 42 IT-42-04 (R1, K7; AC2, AC3) on real PostgreSQL: Delivered, Failed, Retry and Returned write no
 * {@code cod_collections} row and leave {@code payment.state} {@code NOT_COLLECTED}; repeated, replayed and corrected
 * records can never raise the collected total above one active amount (application and database backstops); a record
 * or void makes no refund, no obligation, no notice and no outbox row and touches no catalog, stock or dispatched
 * snapshot. Ticket 35: the money tables are {@code cod_collections} and {@code refund_requests}; a record above the
 * payable total opens one excess request (no intent) that its void withdraws, and a record at the total writes none.
 */
@Tag("integration")
@Tag("regression")
@DisplayName("IT-42-04 collections are never implied and never duplicated (@cross-25-42, @cross-26-42, "
        + "@cross-37-42, @cross-41-42, @cross-39-42)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class CodCollectionRegressionIT {
    private static final Pattern IMPLIED = Pattern.compile(".*(REFUND|COLLECT|PAY|OBLIGATION).*");

    private DiscountTestApi api;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private DeliveryOutcomeTestApi outcomes;
    private CodCollectionTestApi collections;
    private OrderRevisionTestApi revisions;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        var checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        review = new ManualReviewTestApi(checkout);
        dispatch = new DispatchTestApi(review);
        outcomes = new DeliveryOutcomeTestApi(dispatch);
        collections = new CodCollectionTestApi(outcomes);
        revisions = new OrderRevisionTestApi(new CancellationTestApi(outcomes));
        moderator = api.actor("MODERATOR");
        admin = checkout.admin();
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    @BeforeEach
    void resetProviders() { ControlledNotificationProviders.reset(); }

    @AfterEach
    void drain() throws Exception { notifications.drain(); }

    // IT-42-04: a Delivered is not collected
    @Test
    void deliveredWritesNoCollection() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = outcomes.outOrder(PLAIN, null, moderator, d1).id();
        var money = review.moneyFingerprint(id);
        var total = collections.collectionTotal();
        DeliveryOutcomeTestApi.outcomeItem(outcomes.delivered(d1.session(), id, review.version(id)));
        assertThat(review.moneyFingerprint(id)).isEqualTo(money);
        assertThat(collections.collectionTotal()).isEqualTo(total);
        assertThat(collections.collectionRows(id)).isEmpty();
        assertThat(expectPayment(collections.detail(moderator, id))).containsEntry("state", NOT_COLLECTED);
        assertThat(review.outboxEvents(id)).noneMatch(type -> IMPLIED.matcher(type).matches());
    }

    // IT-42-04: b Every Ticket 41 outcome, the staff failed attempt included
    @Test
    void noOutcomeWritesACollection() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        var total = collections.collectionTotal();

        String failed = outcomes.outOrder(PLAIN, null, moderator, d1).id();
        var money = review.moneyFingerprint(failed);
        outcomes.markFailed(d1, failed, DeliveryOutcomeTestApi.NOTE);
        outcomes.retried(moderator, failed, d2);
        outcomes.markFailed(d2, failed, DeliveryOutcomeTestApi.NOTE);
        StaffOrderIT.detail(outcomes.returned(moderator, failed, review.version(failed)));
        assertThat(review.moneyFingerprint(failed)).isEqualTo(money);

        String staff = outcomes.outOrder(PLAIN, null, moderator, d1).id();
        // Ticket 41 OD3: staff record a failed attempt only for an assignee who is no longer eligible.
        dispatch.accountState(d1.id(), "CLOSURE_REQUESTED");
        assertThat(outcomes.staffFailed(admin, staff, review.version(staff), DeliveryOutcomeTestApi.NOTE).statusCode())
                .isEqualTo(200);

        for (String id : List.of(failed, staff)) {
            assertThat(collections.collectionRows(id)).isEmpty();
            assertThat(expectPayment(collections.detail(moderator, id))).containsEntry("state", NOT_COLLECTED)
                    .containsEntry("collected", "0.00");
        }
        assertThat(collections.collectionTotal()).isEqualTo(total);
    }

    // IT-42-04: c Duplicates cannot inflate the total
    @Test
    void repeatedAndReplayedRecordsNeverRaiseTheCollectedTotal() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = collections.deliveredOrder(PLAIN, null, moderator, d1).id();
        BigDecimal payable = collections.payable(id);
        var before = collections.collectionTotal();
        long version = review.version(id);
        var at = collections.deliveredMinute(id);

        assertThat(collections.recordCollection(moderator, id, version, payable, at, null).statusCode()).isEqualTo(200);
        assertError(collections.recordCollection(moderator, id, version, payable, at, null), 409, "STALE_UPDATE");
        assertError(collections.recordCollection(admin, id, version + 1, payable.add(BigDecimal.TEN), at, NOTE), 409,
                "STALE_UPDATE");
        assertThat(collections.collectionTotal().amount()).isEqualByComparingTo(before.amount().add(payable));
        assertThat(collections.collectionTotal().count()).isEqualTo(before.count() + 1);

        assertThat(collections.voidCollection(admin, id, review.version(id), REASON).statusCode()).isEqualTo(200);
        assertThat(collections.recordCollection(moderator, id, review.version(id), payable, at, null).statusCode())
                .isEqualTo(200);
        assertThat(collections.collectionTotal().amount()).as("a void and a new record: still one amount")
                .isEqualByComparingTo(before.amount().add(payable));
        assertThat(collections.collectionRows(id)).hasSize(2);
        assertThat(collections.activeRows(id)).hasSize(1);
    }

    // IT-42-04: d Database backstops by direct SQL
    @Test
    void theDatabaseRefusesASecondActiveRowAndAReusedOrderVersion() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = collections.collectedOrder(PLAIN, null, moderator, d1).id();
        var rows = collections.collectionRows(id);
        long taken = rows.getFirst().orderVersion();
        var total = collections.collectionTotal();

        violation("23505", "uk_cod_collections_active", () -> insert(id, taken + 10, false));
        violation("23505", "uk_cod_collections_version", () -> insert(id, taken, true));
        assertThat(collections.collectionRows(id)).isEqualTo(rows);
        assertThat(collections.collectionTotal()).isEqualTo(total);
    }

    // IT-42-04: e No implied money and no notice
    @Test
    void recordAndVoidMakeNoRefundNoticeOrCatalogChange() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = collections.deliveredOrder(PLAIN, null, moderator, d1).id();
        notifications.drain();
        ControlledNotificationProviders.reset();
        var outbox = review.outboxEvents(id);
        var catalog = outcomes.catalogFingerprint();
        var snapshot = outcomes.dispatchedSnapshot(id);
        var totals = collections.totals(id);

        collections.recorded(moderator, id, collections.payable(id).add(new BigDecimal("4.00")), NOTE);
        assertThat(collections.voidCollection(admin, id, review.version(id), REASON).statusCode()).isEqualTo(200);
        notifications.drain();

        assertThat(review.outboxEvents(id)).as("no outbox row").isEqualTo(outbox);
        assertThat(ControlledNotificationProviders.calls()).as("no notice").isEmpty();
        assertThat(outcomes.catalogFingerprint()).as("catalog and stock").isEqualTo(catalog);
        assertThat(outcomes.dispatchedSnapshot(id)).isEqualTo(snapshot);
        assertThat(collections.totals(id)).as("order totals and lines").isEqualTo(totals);
        // Ticket 35: the record above the total opened one excess request (no intent) and the void withdrew it; no
        // obligation or payment-attempt table exists ("attempt" alone would match current_password_attempt_limits).
        assertThat(requestRows(id)).as("the excess request, withdrawn by the void")
                .containsExactly("COLLECTION_EXCESS WITHDRAWN 4.00");
        assertThat(api.database().query("SELECT table_name FROM information_schema.tables WHERE table_schema = ? "
                + "ORDER BY 1", row -> row.getString(1), api.database().schema()))
                .as("no obligation or payment-attempt table")
                .noneMatch(name -> name.contains("obligation") || name.contains("payment_attempt"));

        // A record at the payable total writes no request row, outbox row or notice.
        assertThat(collections.recordCollection(moderator, id, review.version(id), collections.payable(id),
                collections.deliveredMinute(id), null).statusCode()).isEqualTo(200);
        notifications.drain();
        assertThat(requestRows(id)).as("a record at P writes no request row")
                .containsExactly("COLLECTION_EXCESS WITHDRAWN 4.00");
        assertThat(review.outboxEvents(id)).as("no outbox row").isEqualTo(outbox);
        assertThat(ControlledNotificationProviders.calls()).as("no notice").isEmpty();
    }

    /** Ticket 35: the Order's refund request rows as {@code source state amount}, oldest first. */
    private List<String> requestRows(String orderId) throws SQLException {
        return api.database().query("SELECT source || ' ' || state || ' ' || requested_amount::text FROM "
                + "refund_requests WHERE order_id = ?::uuid ORDER BY order_version", row -> row.getString(1), orderId);
    }

    // IT-39-04h: the collection uses the revised payable (@cross-39-42; AC3 adapted to COD)
    @Test
    void collectionUsesRevisedPayable() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var products = revisions.revisionProducts();
        var order = revisions.threePackOrder(products, api.actor("CUSTOMER"));
        String id = order.id();
        revisions.revised(moderator, id, OrderRevisionTestApi.to(revisions.lineOf(id, products.pack()), 2));
        revisions.ready(moderator, order, d1, false);
        dispatch.pickedUp(d1, id);
        assertThat(outcomes.delivered(d1.session(), id, review.version(id)).statusCode()).isEqualTo(200);
        BigDecimal revised = revisions.payable(id);
        BigDecimal original = api.database().single("SELECT original_total FROM orders WHERE id = ?::uuid",
                BigDecimal.class, id);
        assertThat(revised).isLessThan(original);
        assertThat(expectPayment(revisions.staffView(moderator, id))).containsEntry("state", NOT_COLLECTED)
                .containsEntry("payable", OrderRevisionTestApi.text(revised));

        long version = review.version(id);
        var at = collections.deliveredMinute(id);
        var rows = collections.collectionRows(id);
        assertError(collections.recordCollection(moderator, id, version, original, at, null), 400, "INVALID_REQUEST");
        assertThat(collections.collectionRows(id)).as("the old total needs a note and is refused").isEqualTo(rows);
        var recorded = OrderRevisionTestApi.staffDetail(collections.recordCollection(moderator, id, version, revised,
                at, null));
        assertThat(expectPayment(recorded)).containsEntry("state", "COLLECTED")
                .containsEntry("collected", OrderRevisionTestApi.text(revised)).containsEntry("excess", "0.00")
                .containsEntry("payable", OrderRevisionTestApi.text(revised));
        assertThat(collections.activeRows(id)).hasSize(1);
    }

    // IT-42-04: f The money tables of release 1
    @Test
    void codCollectionsIsTheOnlyMoneyTable() throws Exception {
        assertThat(review.moneyTables()).as("Ticket 42 adds the first money table, Ticket 35 the refund requests, Ticket 36 the Refunds")
                .containsExactly("cod_collections", "refund_requests", "refunds");
    }

    private void insert(String orderId, long orderVersion, boolean voided) throws SQLException {
        api.database().update("INSERT INTO cod_collections (id, order_id, amount, collected_at, order_version, "
                + "recorded_at, voided_at, void_reason, void_order_version) VALUES (gen_random_uuid(), ?::uuid, 1.00, "
                + "now() - interval '1 minute', ?, now(), "
                + (voided ? "now(), 'Synthetic', " + (orderVersion + 1) : "NULL, NULL, NULL") + ")",
                orderId, orderVersion);
    }

    private interface Statement { void run() throws SQLException; }

    private static void violation(String state, String constraint, Statement statement) {
        assertThatThrownBy(statement::run).isInstanceOf(SQLException.class).satisfies(e -> {
            assertThat(((SQLException) e).getSQLState()).isEqualTo(state);
            assertThat(e.getMessage()).contains(constraint);
        });
    }
}
