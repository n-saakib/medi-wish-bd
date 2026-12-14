package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.util.List;
import java.util.Map;

import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.ManualReviewTestApi.REVIEW_QUEUE;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 37 IT-37-04 (R1; C12, C6; AC1, AC3): a catalog {@code requireValidation} change after placement never changes
 * an Order's review (the snapshot line decides): turning the flag off neither approves a pending Order nor undoes a
 * decision, and turning it on never makes a placed Order pending; positive controls prove each edit took effect on new
 * Orders. A rejection cancels without touching money: totals, payment and money-bearing tables (Ticket 42:
 * {@code cod_collections}) stay as they were.
 * Cross-story: 14, 25.
 */
@Tag("integration")
@Tag("regression")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class ManualReviewRegressionIT {
    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        review = new ManualReviewTestApi(checkout);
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

    // IT-37-04: a flag off before a decision
    @Test
    void turningTheFlagOffApprovesNothing() throws Exception {
        var product = review.flaggedProduct();
        var pending = review.place(null, line(product.get("id"), 1));
        var rejected = review.place(null, line(product.get("id"), 1));
        assertThat(review.reject(moderator, rejected.id(), 0, "Synthetic: not suitable").statusCode()).isEqualTo(200);

        var off = api.edit(admin, product, Map.of("requireValidation", false));
        assertThat(off).containsEntry("requireValidation", false);

        assertThat(review.detail(moderator, pending.id())).containsEntry("review", "PENDING");
        assertThat(review.dispatchEligible(moderator, pending.id())).isFalse();
        assertThat(review.reviewRows(pending.id())).isEmpty();
        assertThat(flaggedLines(pending.id())).as("the snapshot line keeps its flag").containsExactly(true);
        assertThat(review.detail(moderator, rejected.id())).containsEntry("review", "REJECTED")
                .containsEntry("status", "CANCELLED");
        var later = review.place(null, line(product.get("id"), 1));
        assertThat(review.detail(moderator, later.id())).as("positive control: the edit took effect")
                .containsEntry("review", "NOT_REQUIRED");
    }

    // IT-37-04: b flag toggled after an approval
    @Test
    void togglingTheFlagKeepsAnApproval() throws Exception {
        var product = review.flaggedProduct();
        var order = review.place(null, line(product.get("id"), 1));
        assertThat(review.approve(moderator, order.id(), 0).statusCode()).isEqualTo(200);

        var off = api.edit(admin, product, Map.of("requireValidation", false));
        assertThat(review.detail(moderator, order.id())).containsEntry("review", "APPROVED");
        api.edit(admin, off, Map.of("requireValidation", true));

        assertThat(review.detail(moderator, order.id())).containsEntry("review", "APPROVED");
        assertThat(review.dispatchEligible(moderator, order.id())).isTrue();
        assertThat(review.reviewRows(order.id())).singleElement()
                .satisfies(row -> assertThat(row.contentsRevision()).isOne());
        assertThat(review.contentsRevision(order.id())).isOne();
    }

    // IT-37-04: c flag on after placement (owner OQ7)
    @Test
    void turningTheFlagOnNeverMakesAPlacedOrderPending() throws Exception {
        var product = checkout.listed("MEDICINE", "20.00", null);
        var order = review.place(null, line(product.get("id"), 1));
        var lines = lines(order.id());

        var on = api.edit(admin, product, Map.of("requireValidation", true));
        assertThat(on).containsEntry("requireValidation", true);

        assertThat(review.detail(moderator, order.id())).containsEntry("review", "NOT_REQUIRED");
        assertThat(review.findInQueue(moderator, REVIEW_QUEUE, order.id())).isNull();
        assertThat(review.reviewRows(order.id())).isEmpty();
        assertThat(lines(order.id())).as("accepted lines unchanged").isEqualTo(lines);
        var later = review.place(null, line(product.get("id"), 1));
        assertThat(review.detail(moderator, later.id())).as("positive control: the edit took effect")
                .containsEntry("review", "PENDING");
    }

    // IT-37-04: d a rejection is not a money refund (C6)
    @Test
    void aRejectionKeepsTheMoney() throws Exception {
        var order = review.flagged(null);
        var money = review.moneyFingerprint(order.id());
        // Ticket 42 adds cod_collections, Ticket 35 refund_requests and Ticket 36 refunds, the money tables of
        // release 1; a rejection writes no row in any (the fingerprint counts all three).
        assertThat(review.moneyTables()).as("release 1 has no payment table")
                .containsExactly("cod_collections", "refund_requests", "refunds");

        assertThat(review.reject(moderator, order.id(), 0, "Synthetic: not suitable").statusCode()).isEqualTo(200);

        assertThat(review.moneyFingerprint(order.id())).isEqualTo(money);
        var shown = review.detail(moderator, order.id());
        assertThat(shown).containsEntry("status", "CANCELLED")
                .containsEntry("payment", StaffOrderIT.notCollected(object(shown.get("summary")).get("total")));
    }

    private List<Boolean> flaggedLines(String orderId) throws Exception {
        return api.database().query("SELECT require_validation FROM order_lines WHERE order_id = ?::uuid "
                + "ORDER BY line_number", row -> row.getBoolean(1), orderId);
    }

    private List<String> lines(String orderId) throws Exception {
        return api.database().query("SELECT r::text FROM order_lines r WHERE order_id = ?::uuid ORDER BY r::text",
                row -> row.getString(1), orderId);
    }
}
