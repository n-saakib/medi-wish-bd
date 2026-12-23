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

import java.math.BigDecimal;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.Callable;

import static bd.mediwish.catalog.CodCollectionTestApi.NOTE;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.RefundTestApi.DECISION;
import static bd.mediwish.catalog.RefundTestApi.REASON;
import static bd.mediwish.catalog.RefundTestApi.REJECTION;
import static bd.mediwish.catalog.RefundTestApi.accountBody;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Tickets 35 and 36, IT-35-09 and IT-36-08 (no SLA, Ticket 59; implementation plan 11.2): whole-request
 * prepared-statement counts. The Refunds tab and the Refunds to send queue cost the same for 1, 20 and 1,000 Orders;
 * the staff, account and guest details cost the same for 1 and 50 completed cycles on one Order (the staff body stays
 * under 512 KiB with 100-unit references and 500-unit reasons and notes); submit, approval and record cost the same
 * after 0 and 3 completed cycles and a rejection after 0 and 3 earlier requests; an unhandled excess costs one
 * statement more for the staff detail and the approval and three for the rejection; the Order's own staff customer and
 * the earlier rejection reason add none. Bulk fixtures are seeded by SQL in this class's own instance and satisfy the
 * section 6 CHECKs with the Refunds summing to at most the collection.
 */
@Tag("integration")
@DisplayName("IT-35-09 and IT-36-08 refund statement counts")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class RefundPerformanceIT {
    private static final BigDecimal FOUR = new BigDecimal("4.00");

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
        refunds = new RefundTestApi(new CodCollectionTestApi(outcomes), outcomes);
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

    // IT-35-09, IT-36-08 (first: a queue of one item needs a schema with one such request)
    @Test
    @Order(1)
    @Tag("performance")
    void theRefundsTabCostsTheSameForOneTwentyAndAThousandPendingOrders() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String approved = refunds.approvedRequest(null, moderator, d1, "1040.00", "200.00").id();
        String pending = refunds.pendingRequest(null, moderator, d1).id();
        assertSameCostForOneTwentyAndAThousand("Refunds", page -> refunds.tab(moderator, page),
                (start, count) -> clonePending(pending, start, count));
        assertSameCostForOneTwentyAndAThousand("Refunds to send", page -> refunds.sendTab(moderator, page),
                (start, count) -> cloneApproved(approved, start, count));
    }

    // IT-35-09, IT-36-08: the details with 1 and 50 completed cycles on one Order
    @Test
    @Order(2)
    @Tag("performance")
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
        assertThat(detail.body().getBytes(StandardCharsets.UTF_8).length)
                .as("the 50-cycle staff body is sized (49 x 3,000 reason bytes) and stays under the 512 KiB "
                        + "frontend bound (W19)").isGreaterThan(49 * 3000).isLessThan(512 * 1024);
        assertThat(statements("staff detail, 50 cycles", () -> checkout.staffDetail(moderator, account.id())))
                .as("fifty cycles cost as one").isEqualTo(staffOne);
        assertThat(statements("account detail, 50 cycles", () -> checkout.detail(k, account.id())))
                .isEqualTo(accountOne);
        assertThat(statements("guest current, 50 cycles", () -> checkout.trackedOrder(guest.cookie())))
                .isEqualTo(guestOne);
        assertThat(accountBody(checkout.detail(k, account.id()))).containsKey("payment");
    }

    // IT-35-09, IT-36-08: the commands after earlier cycles; the excess shape; ownOrder; earlierRejectionReason
    @Test
    @Order(3)
    @Tag("performance")
    void eachShapeHasItsPinnedCount() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        String warm = refunds.approvedRequest(k, moderator, d1, "1.00").id();
        statements("warm-up", () -> refunds.recordRefund(moderator, warm, "1.00", null));

        // Approval, record and submit after 0 and 3 completed cycles.
        String approveFresh = pendingAfter(k, d1, 0);
        String approveThird = pendingAfter(k, d1, 3);
        long approve = approveCount("approve, 0 earlier cycles", approveFresh, "1.00");
        assertThat(approveCount("approve, 3 earlier cycles", approveThird, "1.00")).as("approve constant")
                .isEqualTo(approve);

        String recordFresh = approvedAfter(k, d1, 0);
        String recordThird = approvedAfter(k, d1, 3);
        long record = statements("record, 0 earlier cycles", () -> refunds.recordRefund(moderator, recordFresh, "1.00",
                null));
        assertThat(statements("record, 3 earlier cycles", () -> refunds.recordRefund(moderator, recordThird, "1.00",
                null))).as("record constant").isEqualTo(record);
        // R3-B01: the record's own cost, not only its growth: lock, open request, active collection, Refund sum,
        // Ticket 39's payable read, Refund insert, request completion, Order bump and outbox row, then the staff detail
        // (D5 needs no second read).
        long afterRecord = statements("staff detail after record", () -> checkout.staffDetail(moderator, recordFresh));
        assertThat(record).as("nine statements plus the detail").isEqualTo(afterRecord + 9);

        String submitFresh = refunds.collected(k, moderator, d1).id();
        String submitThird = withCompletedCycles(k, d1, 3);
        long submit = statements("submit, no earlier cycle", () -> refunds.submit(k, submitFresh, REASON));
        assertThat(statements("submit, 3 earlier cycles", () -> refunds.submit(k, submitThird, REASON)))
                .as("submit constant").isEqualTo(submit);

        // Earlier rejections add nothing to a submit or an approval.
        String rejected = withEarlierRequests(refunds.pendingRequest(k, moderator, d1).id(), k);
        refunds.rejected(moderator, rejected, REJECTION);
        assertThat(statements("submit, 4 rejected requests", () -> refunds.submit(k, rejected, REASON)))
                .as("submit after rejections").isEqualTo(submit);
        assertThat(approveCount("approve, 4 rejected requests", rejected, "1.00")).as("approve after rejections")
                .isEqualTo(approve);

        // The staff detail and the rejection after 0 and 3 earlier requests.
        String plain = refunds.pendingRequest(k, moderator, d1).id();
        String plain3 = withEarlierRequests(refunds.pendingRequest(k, moderator, d1).id(), k);
        statements("warm-up", () -> checkout.staffDetail(moderator, plain));
        long detail = statements("staff detail, plain", () -> checkout.staffDetail(moderator, plain));
        assertThat(statements("staff detail, 3 earlier requests", () -> checkout.staffDetail(moderator, plain3)))
                .isEqualTo(detail);
        long reject = rejectCount("reject, plain", plain);
        assertThat(rejectCount("reject, 3 earlier requests", plain3)).as("reject constant").isEqualTo(reject);

        // Floor shape (C31): pending CUSTOMER, active excess, no excess request for it: excessOpenedForActive once
        // each; a reject also reads completedSum (Ticket 36 D12, only with an excess) and inserts the deferred excess
        // request (D14).
        String floor = floorShape(k, d1);
        assertThat(statements("staff detail, floor", () -> checkout.staffDetail(moderator, floor)))
                .as("excessOpenedForActive once").isEqualTo(detail + 1);
        assertThat(approveCount("approve, floor", floor, "4.00")).isEqualTo(approve + 1);
        assertThat(rejectCount("reject, floor", floorShape(k, d1))).isEqualTo(reject + 3);

        // ownOrder: the Order's own staff customer reads the plain detail at the same cost (Q13).
        var self = api.actor("MODERATOR");
        String own = refunds.pendingRequest(self, moderator, d1).id();
        assertThat(statements("staff detail, own Order", () -> checkout.staffDetail(self, own))).isEqualTo(detail);

        // earlierRejectionReason (C33): account detail and guest current cost as on the plain shape (Q22).
        String accountPlain = refunds.pendingRequest(k, moderator, d1).id();
        String accountC33 = deferredShape(refunds.pendingRequest(k, moderator, d1)).id();
        statements("warm-up", () -> checkout.detail(k, accountPlain));
        long account = statements("account detail, plain", () -> checkout.detail(k, accountPlain));
        assertThat(statements("account detail, earlier rejection", () -> checkout.detail(k, accountC33)))
                .isEqualTo(account);
        var guestPlain = refunds.pendingRequest(null, moderator, d1);
        var guestC33 = deferredShape(refunds.pendingRequest(null, moderator, d1));
        statements("warm-up", () -> checkout.trackedOrder(guestPlain.cookie()));
        long guest = statements("guest current, plain", () -> checkout.trackedOrder(guestPlain.cookie()));
        assertThat(statements("guest current, earlier rejection", () -> checkout.trackedOrder(guestC33.cookie())))
                .isEqualTo(guest);
    }

    private interface Queue {
        HttpResponse<String> page(int page) throws Exception;
    }

    private interface Clones {
        void add(int start, int count) throws Exception;
    }

    /** The queue holds one Order; grown to 20 and to 1,000, its first and last page cost as the page of one. */
    private void assertSameCostForOneTwentyAndAThousand(String name, Queue queue, Clones clones) throws Exception {
        assertItems(name + " of 1", queue, 0, 1);
        statements("warm-up", () -> queue.page(0));
        long one = statements(name + " of 1", () -> queue.page(0));

        clones.add(1, 19);
        assertItems(name + " of 20", queue, 0, 20);
        long twenty = statements(name + " of 20", () -> queue.page(0));

        clones.add(20, 980);
        api.database().update("ANALYZE refund_requests");
        assertItems(name + " of 1,000 (page 0)", queue, 0, 20);
        long thousand = statements(name + " of 1,000 (page 0)", () -> queue.page(0));
        assertItems(name + " of 1,000 (page 49)", queue, 49, 20);
        long last = statements(name + " of 1,000 (page 49)", () -> queue.page(49));

        assertThat(twenty).as("%s: a page of 20 costs as a page of 1", name).isEqualTo(one);
        assertThat(thousand).as("%s: page 0 of 1,000", name).isEqualTo(one);
        assertThat(last).as("%s: page 49 of 1,000", name).isEqualTo(one);
    }

    private void assertItems(String label, Queue queue, int page, int count) throws Exception {
        assertThat(items(StaffOrderIT.queue(queue.page(page)), "items")).as(label).hasSize(count);
    }

    /** Clones the template's Order, collection and pending request {@code count} times by SQL (tracking from start). */
    private void clonePending(String templateId, int start, int count) throws Exception {
        api.database().update("WITH ids AS (SELECT g, gen_random_uuid() AS id FROM generate_series(?, ?) g), "
                + "made AS (INSERT INTO orders SELECT (jsonb_populate_record(o, jsonb_build_object('id', ids.id, "
                + "'tracking_number', 'MW-' || lpad(ids.g::text, 4, '0') || '-RFND', 'placement_id', gen_random_uuid(), "
                + "'placed_at', o.placed_at - ids.g * interval '1 second'))).* FROM orders o, ids WHERE o.id = ?::uuid "
                + "RETURNING id), "
                + "cash AS (INSERT INTO cod_collections (id, order_id, amount, collected_at, order_version, recorded_at, "
                + "request_id) SELECT gen_random_uuid(), made.id, c.amount, c.collected_at, c.order_version, "
                + "c.recorded_at, NULL FROM made, cod_collections c WHERE c.order_id = ?::uuid AND c.voided_at IS NULL "
                + "RETURNING order_id) "
                + "INSERT INTO refund_requests (id, order_id, source, state, requested_amount, customer_reason, "
                + "requested_at, order_version) SELECT gen_random_uuid(), cash.order_id, r.source, r.state, "
                + "r.requested_amount, r.customer_reason, r.requested_at + random() * interval '1 hour', r.order_version "
                + "FROM cash, refund_requests r WHERE r.order_id = ?::uuid AND r.state = 'PENDING_REVIEW'",
                start, start + count - 1, templateId, templateId, templateId);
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

    /** Three rejected-then-resubmitted cycles: the Order ends with 3 rejected and one pending request. */
    private String withEarlierRequests(String id, CatalogTestApi.Actor customer) throws Exception {
        for (int i = 0; i < 3; i++) {
            refunds.rejected(moderator, id, REJECTION);
            accountBody(refunds.submit(customer, id, REASON));
        }
        assertThat(refunds.refundRows(id)).hasSize(4);
        return id;
    }

    /** C31: a pending CUSTOMER request, its collection voided and re-recorded with 4.00 excess (no excess request). */
    private String floorShape(CatalogTestApi.Actor k, DispatchTestApi.Person d1) throws Exception {
        var pending = refunds.pendingRequest(k, moderator, d1);
        refunds.voided(moderator, pending.id());
        refunds.record(moderator, pending.id(), pending.paid().add(FOUR), NOTE);
        assertThat(RefundTestApi.figures(refunds.staffDetail(moderator, pending.id())).get(3)).isEqualTo("4.00");
        return pending.id();
    }

    /** C33: the floor shape rejected, opening the deferred excess request shown with the earlier rejection reason. */
    private RefundTestApi.Pending deferredShape(RefundTestApi.Pending pending) throws Exception {
        refunds.voided(moderator, pending.id());
        refunds.record(moderator, pending.id(), pending.paid().add(FOUR), NOTE);
        refunds.rejected(moderator, pending.id(), REJECTION);
        assertThat(refunds.refundRows(pending.id()).getLast().source()).isEqualTo(RefundTestApi.EXCESS);
        return pending;
    }

    private long approveCount(String label, String id, String amount) throws Exception {
        long version = refunds.version(id);
        return statements(label, () -> refunds.approve(moderator, id, version, amount, DECISION));
    }

    private long rejectCount(String label, String id) throws Exception {
        long version = refunds.version(id);
        return statements(label, () -> refunds.reject(moderator, id, version, REJECTION));
    }

    /** Statements prepared while one request is answered {@code 200}. */
    private long statements(String label, Callable<HttpResponse<String>> request) throws Exception {
        statistics.clear();
        var response = request.call();
        assertThat(response.statusCode()).as(label).isEqualTo(200);
        return statistics.getPrepareStatementCount();
    }
}
