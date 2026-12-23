package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.util.ArrayList;
import java.util.List;

import static bd.mediwish.catalog.CancellationTestApi.CANCELLED;
import static bd.mediwish.catalog.CancellationTestApi.CONFIRMED;
import static bd.mediwish.catalog.CancellationTestApi.DEFAULT_CUTOFF;
import static bd.mediwish.catalog.CancellationTestApi.NONE;
import static bd.mediwish.catalog.CancellationTestApi.PLACED;
import static bd.mediwish.catalog.CancellationTestApi.REASON;
import static bd.mediwish.catalog.CancellationTestApi.STATUSES;
import static bd.mediwish.catalog.CancellationTestApi.SUPPORT;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.DELIVERED;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.FAILED;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.RETURNED;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.DispatchTestApi.OUT;
import static bd.mediwish.catalog.DispatchTestApi.READY;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 38 IT-38-04 rows a–f (R1; K15, K17, K19; AC3-N/A, AC4): changing the cutoff is not a timer and writes no
 * Order, status or outbox row; a COD cancellation writes exactly one Order update, one status row and one
 * {@code ORDER_CANCELLED} row and no money row; a widened cutoff never reopens a terminal Order nor reaches past
 * dispatch; accepted evidence and the catalog stay identical; a placement replay after cancellation answers the stored
 * {@code CANCELLED} status (25-deferred, D18). Row g is {@code DispatchGateIT.onlyAnApprovalOfTheCurrentRevisionOpensTheGate}.
 * The class owns its API; every test asserts the default first and restores it in {@code finally}; audit checks are
 * deltas.
 */
@Tag("integration")
@Tag("regression")
@DisplayName("IT-38-04 cancellation regression (@cross-25-38, @cross-40-38, @cross-41-38)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class CancellationRegressionIT {
    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private DeliveryOutcomeTestApi outcomes;
    private CancellationTestApi cancels;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        review = new ManualReviewTestApi(checkout);
        dispatch = new DispatchTestApi(review);
        outcomes = new DeliveryOutcomeTestApi(dispatch);
        cancels = new CancellationTestApi(outcomes);
        moderator = api.actor("MODERATOR");
        admin = checkout.admin();
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    @BeforeEach
    void defaultCutoff() throws Exception {
        ControlledNotificationProviders.reset();
        assertThat(cancels.storedCutoff()).as("starts at the default").isEqualTo(DEFAULT_CUTOFF);
    }

    @AfterEach
    void drain() throws Exception {
        try {
            cancels.restoreDefault(admin);
        } finally {
            notifications.drain();
        }
    }

    // IT-38-04: a not a timer (K15, ACCEPTANCE-CASES 56)
    @Test
    void cyclingTheCutoffWritesNoOrderStatusOrOutboxRow() throws Exception {
        var k = api.actor("CUSTOMER");
        var d1 = dispatch.deliveryPerson();
        var orders = new ArrayList<ManualReviewTestApi.Placed>();
        for (String status : STATUSES) orders.add(cancels.orderIn(status, k, moderator, d1));
        notifications.drain();
        var before = cancels.orderSide();
        int audit = cancels.cutoffAudit().size();
        for (int round = 0; round < 2; round++) {
            for (String cutoff : List.of(CONFIRMED, OUT, DEFAULT_CUTOFF)) cancels.setCutoff(admin, cutoff);
        }
        notifications.drain();
        assertThat(cancels.orderSide()).as("no Order, status, outbox, assignment or review row").isEqualTo(before);
        assertThat(cancels.cutoffAudit()).hasSize(audit + 6);
        for (int i = 0; i < STATUSES.size(); i++) {
            assertThat(cancels.storedStatus(orders.get(i).id())).isEqualTo(STATUSES.get(i));
        }
    }

    // IT-38-04: b no refund or transfer work (K17, ACCEPTANCE-CASES 88); e accepted evidence
    @Test
    void eachCodCancellationWritesExactlyItsThreeRowsAndNoMoneyRow() throws Exception {
        var k = api.actor("CUSTOMER");
        var d1 = dispatch.deliveryPerson();
        var catalog = outcomes.catalogFingerprint();
        for (String status : List.of(PLACED, CONFIRMED, READY)) {
            for (String who : List.of("customer", "guest", "staff")) {
                boolean selfService = !who.equals("staff");
                // Ready is past the default cutoff: customer and guest rows run with the cutoff at Out for delivery.
                if (selfService && status.equals(READY)) cancels.setCutoff(admin, OUT);
                var order = cancels.orderIn(status, who.equals("customer") ? k : null, moderator, d1);
                var money = review.moneyFingerprint(order.id());
                var lines = dispatch.lineRows(order.id());
                long statusRows = review.statusChanges(order.id()).size();
                long outbox = review.outboxEvents(order.id()).size();
                long version = review.version(order.id());
                cancels.cancelledOrder(selfService ? null : moderator, order);
                assertThat(review.version(order.id())).as("one Order update").isEqualTo(version + 1);
                assertThat(review.statusChanges(order.id())).hasSize((int) statusRows + 1);
                assertThat(review.outboxEvents(order.id())).hasSize((int) outbox + 1).contains("ORDER_CANCELLED");
                assertThat(review.moneyFingerprint(order.id())).as(status + "/" + who).isEqualTo(money);
                assertThat(dispatch.lineRows(order.id())).isEqualTo(lines);
                cancels.restoreDefault(admin);
            }
        }
        assertThat(review.moneyTables()).as("no refund, payment or collection work table appeared")
                .allSatisfy(table -> assertThat(api.database().single("SELECT count(*) FROM " + table, Long.class))
                        .isZero());
        assertThat(outcomes.catalogFingerprint()).isEqualTo(catalog);
    }

    // IT-38-04: c terminal not reopened
    @Test
    void aWidenedCutoffNeverReopensATerminalOrder() throws Exception {
        var k = api.actor("CUSTOMER");
        var d1 = dispatch.deliveryPerson();
        var terminal = new ArrayList<ManualReviewTestApi.Placed>();
        for (String status : List.of(CANCELLED, DELIVERED, RETURNED)) terminal.add(cancels.orderIn(status, k, moderator, d1));
        var selfCancelled = review.plain(k);
        cancels.cancelledOrder(null, selfCancelled);
        terminal.add(selfCancelled);
        cancels.setCutoff(admin, OUT);
        for (var order : terminal) {
            String status = cancels.storedStatus(order.id());
            var before = cancels.written(order.id());
            assertThat(cancels.optionShown(order)).as(status).isEqualTo(NONE);
            assertError(cancels.customerCancel(k, order.id()), 409, "STALE_UPDATE");
            assertError(cancels.staffCancel(moderator, order.id(), review.version(order.id()), REASON), 409,
                    "STALE_UPDATE");
            assertThat(cancels.written(order.id())).isEqualTo(before);
            assertThat(cancels.storedStatus(order.id())).isEqualTo(status);
        }
        var guestTerminal = cancels.orderIn(DELIVERED, null, moderator, d1);
        assertError(cancels.guestCancel(cancels.open(guestTerminal)), 409, "STALE_UPDATE");
        assertThat(cancels.storedStatus(guestTerminal.id())).isEqualTo(DELIVERED);
    }

    // IT-38-04: d never past dispatch (Q14; Ticket 43)
    @Test
    void theWidestCutoffNeverAllowsACancelAfterDispatch() throws Exception {
        var k = api.actor("CUSTOMER");
        var d1 = dispatch.deliveryPerson();
        var out = cancels.orderIn(OUT, k, moderator, d1);
        var failed = cancels.orderIn(FAILED, k, moderator, d1);
        cancels.setCutoff(admin, OUT);
        for (var order : List.of(out, failed)) {
            assertThat(cancels.optionShown(order)).isEqualTo(SUPPORT);
            var before = cancels.written(order.id());
            assertError(cancels.customerCancel(k, order.id()), 409, "STALE_UPDATE");
            assertThat(cancels.written(order.id())).isEqualTo(before);
        }
        var before = cancels.written(out.id());
        assertError(cancels.staffCancel(moderator, out.id(), review.version(out.id()), REASON), 409, "STALE_UPDATE");
        assertThat(cancels.written(out.id())).isEqualTo(before);
        cancels.cancelledOrder(null, cancels.orderIn(READY, k, moderator, d1));     // positive control
    }

    // IT-38-04: f replay after cancellation (K19, D18; @cross-25-38)
    @Test
    void aPlacementReplayAfterCancellationAnswersTheStoredStatus() throws Exception {
        var customer = notifications.customer(false);
        var placed = notifications.accountOrder(customer.actor());
        String orderId = review.orderId(placed.tracking());
        var shown = CancellationTestApi.accountDetail(cancels.customerCancel(customer.actor(), orderId));
        assertThat(shown).containsEntry("status", CANCELLED);
        var before = checkout.fingerprint();

        var replay = notifications.replay(placed);
        assertThat(replay.statusCode()).isEqualTo(200);
        var body = json(replay);
        assertThat(body.keySet()).containsExactly("order", "replayed");
        assertThat(body.get("replayed")).isEqualTo(true);
        var order = object(body.get("order"));
        assertThat(order.keySet()).containsExactly("trackingNumber", "status", "paymentMethod", "placedAt", "summary");
        assertThat(order).containsEntry("trackingNumber", placed.tracking()).containsEntry("status", CANCELLED)
                .containsEntry("paymentMethod", api.database().single("SELECT payment_method FROM orders "
                        + "WHERE id = ?::uuid", String.class, orderId));
        assertThat(checkout.fingerprint()).as("nothing written").isEqualTo(before);

        var guest = notifications.guestOrder();
        String guestId = review.orderId(guest.tracking());
        cancels.staffCancelled(moderator, guestId);
        var guestReplay = json(notifications.replay(guest));
        assertThat(object(guestReplay.get("order"))).containsEntry("status", CANCELLED);
        assertThat(guestReplay.keySet()).doesNotContain("guestPassword");
    }
}
