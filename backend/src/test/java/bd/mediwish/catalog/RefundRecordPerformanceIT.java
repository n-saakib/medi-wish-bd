package bd.mediwish.catalog;

import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.TestMethodOrder;

import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.Callable;

import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.RefundTestApi.DECISION;
import static bd.mediwish.catalog.RefundTestApi.REASON;
import static bd.mediwish.catalog.RefundTestApi.accountBody;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 36 IT-36-08 (no SLA, Ticket 59; implementation plan 11.2 and the W20 performance row): whole-request
 * prepared-statement counts, as {@code RefundPerformanceIT}. The Refunds to send queue costs the same for 1, 20 and
 * 1,000 approved Orders; the staff, account and guest details cost the same for 1 and 50 completed cycles on one Order
 * (the staff body stays under 512 KiB with 100-unit references and 500-unit notes); the record, approve and submit cost
 * the same after 0 and 3 earlier completed cycles. Every count is printed for the W20 pins. Bulk fixtures are seeded by
 * SQL in this class's own instance and satisfy the section 6 CHECKs with the Refunds summing to at most the collection.
 * Written test-first: red until the feature exists.
 */
@Tag("integration")
@Tag("performance")
@DisplayName("IT-36-08 refund record statement counts")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class RefundRecordPerformanceIT {
    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private DispatchTestApi dispatch;
    private RefundTestApi refunds;
    private CatalogTestApi.Actor moderator;
    private Statistics statistics;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        var review = new ManualReviewTestApi(checkout);
        dispatch = new DispatchTestApi(review);
        var outcomes = new DeliveryOutcomeTestApi(dispatch);
        var collections = new CodCollectionTestApi(outcomes);
        refunds = new RefundTestApi(collections, outcomes);
        moderator = api.actor("MODERATOR");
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

    // IT-36-08 (first: the queue of one item needs a schema with one approved request)
    @Test
    @Order(1)
    void theRefundsToSendQueueCostsTheSameForOneTwentyAndAThousandApprovedOrders() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var template = refunds.approvedRequest(null, moderator, d1, "1040.00", "200.00");
        assertThat(items(StaffOrderIT.queue(refunds.sendTab(moderator, 0)), "items")).hasSize(1);
        statements("warm-up", () -> refunds.sendTab(moderator, 0));
        long one = statements("Refunds to send of 1", () -> refunds.sendTab(moderator, 0));

        cloneApproved(template.id(), 1, 19);
        assertThat(items(StaffOrderIT.queue(refunds.sendTab(moderator, 0)), "items")).hasSize(20);
        long twenty = statements("Refunds to send of 20", () -> refunds.sendTab(moderator, 0));

        cloneApproved(template.id(), 20, 980);
        api.database().update("ANALYZE refund_requests");
        long thousand = statements("Refunds to send of 1,000 (page 0)", () -> refunds.sendTab(moderator, 0));
        long last = statements("Refunds to send of 1,000 (page 49)", () -> refunds.sendTab(moderator, 49));
        assertThat(items(StaffOrderIT.queue(refunds.sendTab(moderator, 49)), "items")).hasSize(20);
        assertThat(twenty).as("a page of 20 costs as a page of 1").isEqualTo(one);
        assertThat(thousand).isEqualTo(one);
        assertThat(last).isEqualTo(one);
    }

    // IT-36-08: the details with 1 and 50 completed cycles on one Order
    @Test
    @Order(2)
    void theDetailsCostTheSameForOneAndFiftyCompletedCycles() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        var account = refunds.approvedRequest(k, moderator, d1, "1040.00", "1.00");
        var guest = refunds.approvedRequest(null, moderator, d1, "1040.00", "1.00");
        refunds.recordedRefund(moderator, account.id(), "1.00", null);
        refunds.recordedRefund(moderator, guest.id(), "1.00", null);
        statements("warm-up", () -> checkout.staffDetail(moderator, account.id()));
        statements("warm-up", () -> checkout.detail(k, account.id()));
        statements("warm-up", () -> checkout.trackedOrder(guest.cookie()));
        long staffOne = statements("staff detail, 1 cycle", () -> checkout.staffDetail(moderator, account.id()));
        long accountOne = statements("account detail, 1 cycle", () -> checkout.detail(k, account.id()));
        long guestOne = statements("guest current, 1 cycle", () -> checkout.trackedOrder(guest.cookie()));

        for (String id : new String[]{account.id(), guest.id()}) completedCycles(id, 49);
        for (String id : new String[]{account.id(), guest.id()}) {
            assertThat(refunds.refundRecords(id)).hasSize(50);
            assertThat(refunds.completedSum(id)).isEqualByComparingTo("50.00");
        }
        var detail = checkout.staffDetail(moderator, account.id());
        assertThat(RefundTestApi.refunds(RefundTestApi.staffDetail(detail))).hasSize(50);
        int bytes = detail.body().getBytes(StandardCharsets.UTF_8).length;
        System.out.printf("Ticket 36 IT-36-08 detail, 50 cycles: %d bytes%n", bytes);
        assertThat(bytes).as("the 50-cycle staff body stays under the 512 KiB frontend bound").isLessThan(512 * 1024);
        assertThat(statements("staff detail, 50 cycles", () -> checkout.staffDetail(moderator, account.id())))
                .as("fifty cycles cost as one").isEqualTo(staffOne);
        assertThat(statements("account detail, 50 cycles", () -> checkout.detail(k, account.id())))
                .isEqualTo(accountOne);
        assertThat(statements("guest current, 50 cycles", () -> checkout.trackedOrder(guest.cookie())))
                .isEqualTo(guestOne);
        assertThat(accountBody(checkout.detail(k, account.id()))).containsKey("payment");
    }

    // IT-36-08: record, approve and submit after 0 and 3 earlier completed cycles
    @Test
    @Order(3)
    void eachCommandCostsTheSameAfterZeroAndThreeEarlierCycles() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        String warm = refunds.approvedRequest(k, moderator, d1, "1.00").id();
        statements("warm-up", () -> refunds.recordRefund(moderator, warm, "1.00", null));

        String approveFresh = pendingAfter(k, d1, 0);
        String approveThird = pendingAfter(k, d1, 3);
        long approve = statements("approve, 0 earlier cycles", () -> refunds.approve(moderator, approveFresh,
                refunds.version(approveFresh), "1.00", DECISION));
        assertThat(statements("approve, 3 earlier cycles", () -> refunds.approve(moderator, approveThird,
                refunds.version(approveThird), "1.00", DECISION))).as("approve constant").isEqualTo(approve);

        String recordFresh = approvedAfter(k, d1, 0);
        String recordThird = approvedAfter(k, d1, 3);
        long record = statements("record, 0 earlier cycles", () -> refunds.recordRefund(moderator, recordFresh, "1.00",
                null));
        assertThat(statements("record, 3 earlier cycles", () -> refunds.recordRefund(moderator, recordThird, "1.00",
                null))).as("record constant").isEqualTo(record);
        // R3-B01: the record's own cost, not only its growth: lock, open request, active collection, Refund sum,
        // Ticket 39's payable read, Refund insert, request completion, Order bump and outbox row, then the staff detail
        // (D5 needs no second read).
        long detail = statements("staff detail after record", () -> checkout.staffDetail(moderator, recordFresh));
        assertThat(record).as("nine statements plus the detail").isEqualTo(detail + 9);

        String submitFresh = refunds.collected(k, moderator, d1).id();
        String submitThird = withCompletedCycles(k, d1, 3);
        long submit = statements("submit, no earlier cycle", () -> refunds.submit(k, submitFresh, REASON));
        assertThat(statements("submit, 3 earlier cycles", () -> refunds.submit(k, submitThird, REASON)))
                .as("submit constant").isEqualTo(submit);
    }

    /** An Order with {@code cycles} completed cycles and one pending request. */
    private String pendingAfter(CatalogTestApi.Actor k, DispatchTestApi.Person d1, int cycles) throws Exception {
        if (cycles == 0) return refunds.pendingRequest(k, moderator, d1).id();
        String id = withCompletedCycles(k, d1, cycles);
        accountBody(refunds.submit(k, id, REASON));
        return id;
    }

    /** An Order with {@code cycles} completed cycles and one approved, unrecorded request of 1.00. */
    private String approvedAfter(CatalogTestApi.Actor k, DispatchTestApi.Person d1, int cycles) throws Exception {
        String id = pendingAfter(k, d1, cycles);
        refunds.approved(moderator, id, "1.00");
        return id;
    }

    /** An Order with {@code count} real submit, approve and record cycles of 1.00 each; no request left open. */
    private String withCompletedCycles(CatalogTestApi.Actor k, DispatchTestApi.Person d1, int count) throws Exception {
        String id = refunds.pendingRequest(k, moderator, d1).id();
        for (int cycle = 0; cycle < count; cycle++) {
            if (cycle > 0) accountBody(refunds.submit(k, id, REASON));
            refunds.approved(moderator, id, "1.00");
            refunds.recordedRefund(moderator, id, "1.00", null);
        }
        assertThat(refunds.refundRecords(id)).hasSize(count);
        return id;
    }

    /** Adds {@code count} completed CUSTOMER requests of 1.00 with their Refunds to the Order by SQL (section 6 CHECKs hold). */
    private void completedCycles(String orderId, int count) throws Exception {
        api.database().update("WITH made AS (INSERT INTO refund_requests (id, order_id, source, state, "
                + "requested_amount, customer_reason, requested_at, order_version, approved_amount, decision_reason, "
                + "decided_by_user_id, decided_at, decided_order_version) SELECT gen_random_uuid(), ?::uuid, 'CUSTOMER', "
                + "'COMPLETED', 1.00, repeat(chr(2453), 500), now() - g * interval '1 minute', g, 1.00, "
                + "repeat(chr(2453), 500), ?::uuid, now() - g * interval '1 minute' + interval '1 second', g + 1 "
                + "FROM generate_series(1, ?) g "
                + "RETURNING id, order_version) "
                + "INSERT INTO refunds (id, order_id, refund_request_id, amount, refunded_on, reference, note, "
                + "recorded_by_user_id, recorded_at, order_version) SELECT gen_random_uuid(), ?::uuid, made.id, 1.00, "
                + "(now() AT TIME ZONE 'Asia/Dhaka')::date, repeat('r', 100), repeat(chr(2453), 500), ?::uuid, now(), "
                + "made.order_version + 2 "
                + "FROM made", orderId, moderator.userId().toString(), count, orderId, moderator.userId().toString());
    }

    /** Clones the template's Order, collection and approved request {@code count} times by SQL (tracking from start). */
    private void cloneApproved(String templateId, int start, int count) throws Exception {
        api.database().update("WITH ids AS (SELECT g, gen_random_uuid() AS id FROM generate_series(?, ?) g), "
                + "made AS (INSERT INTO orders SELECT (jsonb_populate_record(o, jsonb_build_object('id', ids.id, "
                + "'tracking_number', 'MW-' || lpad(ids.g::text, 4, '0') || '-RFNT', 'placement_id', gen_random_uuid(), "
                + "'placed_at', o.placed_at - ids.g * interval '1 second'))).* FROM orders o, ids WHERE o.id = ?::uuid "
                + "RETURNING id), "
                + "cash AS (INSERT INTO cod_collections (id, order_id, amount, collected_at, order_version, recorded_at, "
                + "request_id) SELECT gen_random_uuid(), made.id, c.amount, c.collected_at, c.order_version, "
                + "c.recorded_at, NULL FROM made, cod_collections c WHERE c.order_id = ?::uuid AND c.voided_at IS NULL "
                + "RETURNING order_id) "
                + "INSERT INTO refund_requests (id, order_id, source, state, requested_amount, customer_reason, "
                + "requested_at, order_version, approved_amount, decision_reason, decided_at, decided_order_version) "
                + "SELECT gen_random_uuid(), cash.order_id, r.source, r.state, r.requested_amount, r.customer_reason, "
                + "r.requested_at, r.order_version, r.approved_amount, r.decision_reason, "
                + "r.decided_at + random() * interval '1 hour', r.decided_order_version "
                + "FROM cash, refund_requests r WHERE r.order_id = ?::uuid AND r.state = 'APPROVED'",
                start, start + count - 1, templateId, templateId, templateId);
    }

    /** Statements prepared while one request is answered {@code 200}; prints the count and time. */
    private long statements(String label, Callable<HttpResponse<String>> request) throws Exception {
        statistics.clear();
        long started = System.nanoTime();
        var response = request.call();
        long millis = (System.nanoTime() - started) / 1_000_000;
        assertThat(response.statusCode()).as(label).isEqualTo(200);
        long count = statistics.getPrepareStatementCount();
        System.out.printf("Ticket 36 IT-36-08 %s: %d statements, %d ms%n", label, count, millis);
        return count;
    }
}
