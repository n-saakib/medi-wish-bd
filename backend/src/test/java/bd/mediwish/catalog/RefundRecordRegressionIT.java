package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.net.http.HttpResponse;
import java.util.List;
import java.util.Map;
import java.util.TimeZone;

import static bd.mediwish.catalog.RefundTestApi.APPROVED;
import static bd.mediwish.catalog.RefundTestApi.COMPLETED;
import static bd.mediwish.catalog.RefundTestApi.LOG_TOTAL;
import static bd.mediwish.catalog.RefundTestApi.PENDING;
import static bd.mediwish.catalog.RefundTestApi.REASON;
import static bd.mediwish.catalog.RefundTestApi.REFUNDED;
import static bd.mediwish.catalog.RefundTestApi.accountBody;
import static bd.mediwish.catalog.RefundTestApi.customerPayment;
import static bd.mediwish.catalog.RefundTestApi.dhakaToday;
import static bd.mediwish.catalog.RefundTestApi.expectCustomer;
import static bd.mediwish.catalog.RefundTestApi.figures;
import static bd.mediwish.catalog.RefundTestApi.recordBody;
import static bd.mediwish.catalog.RefundTestApi.syntheticRefundReference;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 36 IT-36-03 (R1) on real PostgreSQL, on the fixture collected 1,040.00: a Refund counts once. The same record
 * sent again writes nothing; over several cycles it counts once in every figure and in the next request's cap C - R,
 * the collection cannot be voided once a Refund exists (D13) and a full refund leaves nothing to ask for. The JVM zone
 * is pinned to UTC, as in {@link RefundRecordIT}.
 */
@Tag("integration")
@Tag("regression")
@DisplayName("IT-36-03 refund record R1 (@cross-35-36, @cross-42-36)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class RefundRecordRegressionIT {
    private static final String TOTAL = LOG_TOTAL;
    private static final String SHORT_NOTE = "Customer accepted the smaller amount at the counter.";

    private TimeZone previousZone;
    private DiscountTestApi api;
    private NotificationTestApi notifications;
    private DispatchTestApi dispatch;
    private CodCollectionTestApi collections;
    private RefundTestApi refunds;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;

    @BeforeAll
    void seed() throws Exception {
        previousZone = TimeZone.getDefault();
        TimeZone.setDefault(TimeZone.getTimeZone("UTC"));
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        var checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        var review = new ManualReviewTestApi(checkout);
        dispatch = new DispatchTestApi(review);
        var outcomes = new DeliveryOutcomeTestApi(dispatch);
        collections = new CodCollectionTestApi(outcomes);
        refunds = new RefundTestApi(collections, outcomes);
        moderator = api.actor("MODERATOR");
        admin = checkout.admin();
    }

    @AfterAll
    void close() throws Exception {
        try {
            if (api != null) api.close();
        } finally {
            TimeZone.setDefault(previousZone);
        }
    }

    @BeforeEach
    void resetProviders() { ControlledNotificationProviders.reset(); }

    @AfterEach
    void drain() throws Exception { notifications.drain(); }

    // IT-36-02a: one record, however often it is sent (C6)
    @Test
    void theSameRecordSentAgainWritesNothing() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        String id = refunds.approvedRequest(k, moderator, d1, TOTAL, "200.00").id();
        var money = refunds.collectedMoney(id);
        long version = refunds.version(id);
        var body = recordBody(version, "200.00", dhakaToday().toString(), syntheticRefundReference(), null);
        assertThat(refunds.recordRefund(moderator, id, body).statusCode()).isEqualTo(200);
        var rows = refunds.refundRecords(id);
        var written = refunds.written(id);

        for (int attempt = 1; attempt <= 5; attempt++) {
            assertError(refunds.recordRefund(moderator, id, body), 409, "STALE_UPDATE");
        }
        assertThat(refunds.refundRecords(id)).as("one Refund").isEqualTo(rows).hasSize(1);
        assertThat(refunds.written(id)).as("nothing written").isEqualTo(written);
        assertThat(refunds.version(id)).as("one bump").isEqualTo(version + 1);
        assertThat(refunds.events(id, "REFUND_COMPLETED")).as("one notice").isOne();
        assertThat(refunds.collectedMoney(id)).as("no collected money moved").isEqualTo(money);
    }

    // IT-36-01i, IT-36-02c, IT-36-03b, c: several cycles up to a full refund (C5, C17, C18, R1)
    @Test
    @Tag("contract")
    @Tag("regression")
    void refundingEverythingLeavesNothingToAskFor() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        String id = refunds.approvedRequest(k, moderator, d1, TOTAL, "200.00").id();
        var money = refunds.collectedMoney(id);

        refunds.recordedRefund(moderator, id, "200.00", null);
        step("200.00 recorded", id, money, "200.00", "0.00", "840.00", null);
        assertThat(refunds.openRequests(id)).as("no open approval, R > 0").isZero();
        expect(k, id, "200.00", true, REFUNDED, "200.00");
        for (var actor : new CatalogTestApi.Actor[]{moderator, admin}) assertVoidRefused(actor, id);
        assertThat(collections.activeRows(id)).as("the collection stays active").hasSize(1);

        accountBody(refunds.submit(k, id, REASON));
        assertThat(refunds.refundRows(id).getLast().requestedAmount()).as("C - R, not C").isEqualTo("840.00");
        var requested = step("asked again", id, money, "200.00", "840.00", "0.00", "0.01");
        assertThat(RefundTestApi.refunds(requested)).extracting(entry -> entry.get("state"))
                .containsExactly(COMPLETED, PENDING);
        expect(k, id, "200.00", false, "REQUESTED", null);
        assertVoidRefused(moderator, id);
        refused(id, () -> refunds.approve(moderator, id, refunds.version(id), "840.01", RefundTestApi.DECISION), 400,
                "INVALID_REQUEST");

        refunds.approved(moderator, id, "300.00");
        step("300.00 approved", id, money, "200.00", "300.00", "540.00", "0.01");
        expect(k, id, "200.00", false, APPROVED, "300.00");
        refused(id, () -> refunds.recordRefund(moderator, id, "300.01", null), 400, "INVALID_REQUEST");

        refunds.recordedRefund(moderator, id, "250.00", SHORT_NOTE);
        step("250.00 recorded with a note", id, money, "450.00", "0.00", "590.00", null);
        expect(k, id, "450.00", true, REFUNDED, "250.00");

        accountBody(refunds.submit(k, id, REASON));
        assertThat(refunds.refundRows(id).getLast().requestedAmount()).as("C - R").isEqualTo("590.00");
        step("asked again", id, money, "450.00", "590.00", "0.00", "0.01");
        refused(id, () -> refunds.approve(moderator, id, refunds.version(id), "590.01", RefundTestApi.DECISION), 400,
                "INVALID_REQUEST");

        refunds.approved(moderator, id, "590.00");
        refunds.recordedRefund(moderator, id, "590.00", null);
        step("590.00 approved and recorded", id, money, "1040.00", "0.00", "0.00", null);
        expect(k, id, "1040.00", false, REFUNDED, "590.00");
        refused(id, () -> refunds.submit(k, id, REASON), 409, "STALE_UPDATE");
        assertVoidRefused(moderator, id);

        assertThat(refunds.refundRecords(id)).hasSize(3);
        assertThat(refunds.refundRows(id)).extracting(RefundTestApi.RefundRow::state)
                .containsExactly(COMPLETED, COMPLETED, COMPLETED);
        assertThat(refunds.outboxRefundEvents(id).stream().filter(event -> event.type().equals("REFUND_COMPLETED"))
                .map(RefundTestApi.RefundEvent::refundRequestId).toList()).hasSize(3).doesNotHaveDuplicates();
    }

    /** The figures after a step, the Refunds' sum equal to the refunded figure and no collected money moved. */
    private Map<String, Object> step(String label, String id, List<String> money, String refunded, String open,
                                     String refundable, String floor) throws Exception {
        var shown = refunds.staffDetail(moderator, id);
        assertThat(figures(shown)).as(label).containsExactly(refunded, open, refundable, floor, false);
        assertThat(refunds.completedSum(id)).as(label).isEqualByComparingTo(refunded);
        assertThat(refunds.collectedMoney(id)).as("%s: no collected money moved", label).isEqualTo(money);
        return shown;
    }

    /** The account's refund section; a Refund's day is the latest record's. */
    private void expect(CatalogTestApi.Actor customer, String id, String refunded, boolean canRequest, String state,
                        String amount) throws Exception {
        String refundedOn = REFUNDED.equals(state)
                ? refunds.refundRecords(id).getLast().refundedOn().toString() : null;
        expectCustomer(customerPayment(refunds.account(customer, id)), TOTAL, refunded, canRequest, state, amount,
                REASON, null, null, refundedOn);
    }

    private interface Command {
        HttpResponse<String> send() throws Exception;
    }

    private void refused(String id, Command command, int status, String code) throws Exception {
        var before = refunds.written(id);
        assertError(command.send(), status, code);
        assertThat(refunds.written(id)).as("refused: nothing written").isEqualTo(before);
    }

    private void assertVoidRefused(CatalogTestApi.Actor staff, String id) throws Exception {
        refused(id, () -> collections.voidCollection(staff, id, refunds.version(id), CodCollectionTestApi.REASON), 400,
                "INVALID_REQUEST");
    }
}
