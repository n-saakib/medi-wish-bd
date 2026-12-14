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
 * Ticket 35 IT-35-09 (no SLA, Ticket 59; implementation plan 11.2): whole-request prepared-statement counts, as
 * {@code CodCollectionPerformanceIT}. The Refunds tab costs the same for 1, 20 and 1,000 pending Orders; the staff
 * detail the same for 1 and 50 requests on one Order; on the plain shape the staff detail, approve and reject cost
 * the same with 0 and 3 earlier requests and the submit the same across those fixtures; the Q23 floor shape costs
 * exactly one statement more for the staff detail, approve and reject; the Order's own staff customer and the earlier
 * rejection reason add no statement. Every count is printed for the W21 pins. Bulk fixtures are seeded by SQL
 * {@code generate_series} in this class's own instance. Written test-first: red until the feature exists.
 */
@Tag("integration")
@Tag("performance")
@DisplayName("IT-35-09 refund statement counts")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class RefundPerformanceIT {
    private static final BigDecimal FOUR = new BigDecimal("4.00");

    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private DispatchTestApi dispatch;
    private CodCollectionTestApi collections;
    private RefundTestApi refunds;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;
    private Statistics statistics;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        var review = new ManualReviewTestApi(checkout);
        dispatch = new DispatchTestApi(review);
        var outcomes = new DeliveryOutcomeTestApi(dispatch);
        collections = new CodCollectionTestApi(outcomes);
        refunds = new RefundTestApi(collections, outcomes);
        moderator = api.actor("MODERATOR");
        admin = checkout.admin();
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

    // IT-35-09 (first: the tab of one item needs a schema with one pending request)
    @Test
    @Order(1)
    void theRefundsTabCostsTheSameForOneTwentyAndAThousandPendingOrders() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var template = refunds.pendingRequest(null, moderator, d1);
        assertThat(items(StaffOrderIT.queue(refunds.tab(moderator, 0)), "items")).hasSize(1);
        statements("warm-up", () -> refunds.tab(moderator, 0));
        long one = statements("Refunds tab of 1", () -> refunds.tab(moderator, 0));

        clonePending(template.id(), 1, 19);
        assertThat(items(StaffOrderIT.queue(refunds.tab(moderator, 0)), "items")).hasSize(20);
        long twenty = statements("Refunds tab of 20", () -> refunds.tab(moderator, 0));

        clonePending(template.id(), 20, 980);
        api.database().update("ANALYZE refund_requests");
        long thousand = statements("Refunds tab of 1,000 (page 0)", () -> refunds.tab(moderator, 0));
        long last = statements("Refunds tab of 1,000 (page 49)", () -> refunds.tab(moderator, 49));
        assertThat(items(StaffOrderIT.queue(refunds.tab(moderator, 49)), "items")).hasSize(20);
        assertThat(twenty).as("a page of 20 costs as a page of 1").isEqualTo(one);
        assertThat(thousand).isEqualTo(one);
        assertThat(last).isEqualTo(one);
    }

    // IT-35-09: the staff detail with 1 and 50 requests on one Order
    @Test
    @Order(2)
    void theStaffDetailCostsTheSameForOneAndFiftyRequests() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String id = refunds.pendingRequest(null, moderator, d1).id();
        statements("warm-up", () -> checkout.staffDetail(moderator, id));
        long one = statements("detail, 1 request", () -> checkout.staffDetail(moderator, id));
        // 49 earlier rejected requests by SQL with two 500-unit 3-byte reasons each (U+0995, as section 14 sizes);
        // only the Order version order matters to the read.
        api.database().update("INSERT INTO refund_requests (id, order_id, source, state, requested_amount, "
                + "customer_reason, requested_at, order_version, decision_reason, decided_at, decided_order_version) "
                + "SELECT gen_random_uuid(), ?::uuid, 'CUSTOMER', 'REJECTED', 1.00, repeat(chr(2453), 500), "
                + "now() - g * interval '1 minute', g, repeat(chr(2453), 500), now(), g + 1 "
                + "FROM generate_series(1, 49) g", id);
        var detail = checkout.staffDetail(moderator, id);
        assertThat(RefundTestApi.refunds(RefundTestApi.staffDetail(detail))).hasSize(50);
        int bytes = detail.body().getBytes(StandardCharsets.UTF_8).length;
        System.out.printf("Ticket 35 IT-35-09 detail, 50 requests: %d bytes%n", bytes);
        assertThat(bytes).as("the 50-request staff body is sized (49 x 3,000 reason bytes) and stays under the "
                + "512 KiB frontend bound (W19)").isGreaterThan(49 * 3000).isLessThan(512 * 1024);
        long fifty = statements("detail, 50 requests", () -> checkout.staffDetail(moderator, id));
        assertThat(fifty).as("fifty requests cost as one").isEqualTo(one);
    }

    // IT-35-09: the plain shape with 0 and 3 earlier requests; the floor shape; ownOrder; earlierRejectionReason
    @Test
    @Order(3)
    void eachShapeHasItsPinnedCount() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();

        // Submit: constant across fixtures.
        String fresh = refunds.collected(k, moderator, d1).id();
        String earlier = withEarlierRequests(refunds.pendingRequest(k, moderator, d1).id(), k);
        refunds.rejected(moderator, earlier, REJECTION);
        String warm = refunds.collected(k, moderator, d1).id();
        statements("warm-up", () -> refunds.submit(k, warm, REASON));
        long submitFresh = statements("submit, no earlier request", () -> refunds.submit(k, fresh, REASON));
        long submitEarlier = statements("submit, 4 earlier requests", () -> refunds.submit(k, earlier, REASON));
        assertThat(submitEarlier).as("submit constant").isEqualTo(submitFresh);

        // Plain shape: detail, approve and reject with 0 and 3 earlier requests.
        String plain = refunds.pendingRequest(k, moderator, d1).id();
        String plain3 = withEarlierRequests(refunds.pendingRequest(k, moderator, d1).id(), k);
        statements("warm-up", () -> checkout.staffDetail(moderator, plain));
        long detail = statements("staff detail, plain", () -> checkout.staffDetail(moderator, plain));
        assertThat(statements("staff detail, plain, 3 earlier", () -> checkout.staffDetail(moderator, plain3)))
                .isEqualTo(detail);
        long approve = approveCount("approve, plain", plain);
        assertThat(approveCount("approve, plain, 3 earlier", plain3)).isEqualTo(approve);
        String rejectPlain = refunds.pendingRequest(k, moderator, d1).id();
        String rejectPlain3 = withEarlierRequests(refunds.pendingRequest(k, moderator, d1).id(), k);
        long reject = rejectCount("reject, plain", rejectPlain);
        assertThat(rejectCount("reject, plain, 3 earlier", rejectPlain3)).isEqualTo(reject);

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

    // IT-35-09: record and void with and without excess, printed for the W21 pins (Q11)
    @Test
    @Order(4)
    void recordAndVoidCountsArePrinted() throws Exception {
        var d1 = dispatch.deliveryPerson();
        for (boolean excess : new boolean[]{false, true}) {
            String id = collections.deliveredOrder(DispatchTestApi.Kind.PLAIN, null, moderator, d1).id();
            BigDecimal amount = excess ? collections.payable(id).add(FOUR) : collections.payable(id);
            String note = excess ? NOTE : null;
            var at = collections.deliveredMinute(id);
            long record = statements("record, " + (excess ? "excess" : "at payable"), () ->
                    collections.recordCollection(moderator, id, refunds.version(id), amount, at, note));
            long voided = statements("void, " + (excess ? "pending excess request" : "no request"), () ->
                    collections.voidCollection(admin, id, refunds.version(id), CodCollectionTestApi.REASON));
            assertThat(record).isPositive();
            assertThat(voided).isPositive();
        }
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

    private long approveCount(String label, String id) throws Exception { return approveCount(label, id, "0.01"); }

    private long approveCount(String label, String id, String amount) throws Exception {
        long version = refunds.version(id);
        return statements(label, () -> refunds.approve(moderator, id, version, amount, DECISION));
    }

    private long rejectCount(String label, String id) throws Exception {
        long version = refunds.version(id);
        return statements(label, () -> refunds.reject(moderator, id, version, REJECTION));
    }

    /** Statements prepared while one request is answered {@code 200}; prints the count and time. */
    private long statements(String label, Callable<HttpResponse<String>> request) throws Exception {
        statistics.clear();
        long started = System.nanoTime();
        var response = request.call();
        long millis = (System.nanoTime() - started) / 1_000_000;
        assertThat(response.statusCode()).as(label).isEqualTo(200);
        long count = statistics.getPrepareStatementCount();
        System.out.printf("Ticket 35 IT-35-09 %s: %d statements, %d ms%n", label, count, millis);
        return count;
    }
}
