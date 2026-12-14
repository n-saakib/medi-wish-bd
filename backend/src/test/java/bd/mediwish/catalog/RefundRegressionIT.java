package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import static bd.mediwish.catalog.RefundTestApi.REASON;
import static bd.mediwish.catalog.RefundTestApi.REJECTION;
import static bd.mediwish.catalog.RefundTestApi.accountBody;
import static bd.mediwish.catalog.RefundTestApi.money;
import static bd.mediwish.catalog.RefundTestApi.trackedBody;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 35 IT-35-03 (R1): one obligation per Order, and requests and decisions move no collected money. A submit, an
 * approval and a rejection leave the Order's collection rows, status, status history, totals and lines identical and
 * the active collection total of the whole table unchanged; {@code orders.version} rises by one per accepted step only
 * (D4). The money-table list holds {@code cod_collections} and {@code refund_requests} (the exact list is pinned by
 * IT-35-08). Rows repeated elsewhere are referenced there: repeats IT-35-02a, the outstanding identity IT-35-01f,
 * rejection then a new request IT-35-01g, the open-index backstop IT-35-08, one obligation across sources IT-35-04c.
 * Written test-first: red until the feature exists.
 */
@Tag("integration")
@Tag("regression")
@DisplayName("IT-35-03 refund requests move no money (@cross-25-35, @cross-42-35)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class RefundRegressionIT {
    private DiscountTestApi api;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private CodCollectionTestApi collections;
    private RefundTestApi refunds;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        var checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        review = new ManualReviewTestApi(checkout);
        dispatch = new DispatchTestApi(review);
        var outcomes = new DeliveryOutcomeTestApi(dispatch);
        collections = new CodCollectionTestApi(outcomes);
        refunds = new RefundTestApi(collections, outcomes);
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

    // IT-35-03b: money unchanged through submit and approve (account) and submit and reject (guest)
    @Test
    void requestsAndDecisionsMoveNoCollectedMoney() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();

        var account = refunds.collected(k, moderator, d1);
        var total = collections.collectionTotal();
        var money = refunds.collectedMoney(account.id());
        long version = refunds.version(account.id());
        accountBody(refunds.submit(k, account.id(), REASON));
        assertThat(refunds.collectedMoney(account.id())).as("after submit").isEqualTo(money);
        assertThat(refunds.version(account.id())).isEqualTo(version + 1);
        refunds.approved(moderator, account.id(), money(collections.payable(account.id())));
        assertThat(refunds.collectedMoney(account.id())).as("after approve").isEqualTo(money);
        assertThat(refunds.version(account.id())).isEqualTo(version + 2);
        assertThat(collections.collectionTotal()).as("no collection inserted or changed").isEqualTo(total);

        var guest = refunds.collected(null, moderator, d1);
        total = collections.collectionTotal();
        money = refunds.collectedMoney(guest.id());
        version = refunds.version(guest.id());
        String cookie = refunds.guestCookie(guest);
        trackedBody(refunds.submitGuest(cookie, REASON));
        assertThat(refunds.collectedMoney(guest.id())).as("after guest submit").isEqualTo(money);
        trackedBody(refunds.submitGuest(cookie, "A repeat changes nothing."));
        assertThat(refunds.version(guest.id())).as("a repeat does not bump").isEqualTo(version + 1);
        refunds.rejected(admin, guest.id(), REJECTION);
        assertThat(refunds.collectedMoney(guest.id())).as("after reject").isEqualTo(money);
        assertThat(refunds.version(guest.id())).isEqualTo(version + 2);
        assertThat(collections.collectionTotal()).isEqualTo(total);
    }

    // IT-35-03g: the money-table list
    @Test
    void theMoneyTablesIncludeTheRefundRequests() throws Exception {
        assertThat(review.moneyTables()).contains("cod_collections", "refund_requests", "refunds");
    }
}
