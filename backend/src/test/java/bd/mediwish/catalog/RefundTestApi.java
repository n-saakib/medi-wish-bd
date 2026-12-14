package bd.mediwish.catalog;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.net.http.HttpResponse;
import java.sql.SQLException;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;

import static bd.mediwish.catalog.CheckoutApi.ACCOUNT_ORDERS;
import static bd.mediwish.catalog.CheckoutApi.GUEST_CURRENT;
import static bd.mediwish.catalog.CheckoutApi.STAFF_ORDERS;
import static bd.mediwish.catalog.CheckoutApi.trackingHeaders;
import static bd.mediwish.catalog.CodCollectionTestApi.text;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.PublicCartQuoteIT.encode;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 35 and 36 shared IT helper (e2e plan section 5): the customer submit as an account and as a guest cookie, the staff
 * review, the Refunds tab, the exact customer ({@code payment} after {@code delivery}, implementation plan A6) and staff
 * ({@code payment} widened after Ticket 42's keys, A7) projections with their consistency rules, the
 * {@code pendingRequest} builder (a collected Order plus one accepted, asserted submit) and SQL readers for
 * {@code refund_requests} and the refund outbox rows. {@link #submitBody} and {@link #reviewBody} are the only place
 * the owner-answer body shapes (Q1 to Q4) live. Everything goes through the real HTTP API and real PostgreSQL, so the
 * tests compile before the feature exists; no production type is used. Reasons and amounts are compared by equality
 * or length only and never logged.
 *
 * <p>Ticket 36 widens it: the record command ({@link #recordBody} is the only place its body shape lives), the
 * {@code refunds} table readers, the Refunds to send queue, the Asia/Dhaka date helpers and the widened A4 and A5
 * consistency rules ({@code REFUNDED}, {@code COMPLETED}, the {@code refund} object, {@code minApproval} while open).
 */
final class RefundTestApi {
    static final String GUEST_REFUND = GUEST_CURRENT + "/refund-request";
    static final String TAB = "?refund=PENDING";
    static final String APPROVE = "APPROVE";
    static final String REJECT = "REJECT";
    static final String PENDING = "PENDING_REVIEW";
    static final String APPROVED = "APPROVED";
    static final String REJECTED = "REJECTED";
    static final String WITHDRAWN = "WITHDRAWN";
    static final String COMPLETED = "COMPLETED";
    static final String REFUNDED = "REFUNDED";
    static final String CUSTOMER = "CUSTOMER";
    static final String EXCESS = "COLLECTION_EXCESS";
    static final List<String> EVENT_TYPES = List.of("REFUND_REQUESTED", "REFUND_APPROVED", "REFUND_REJECTED",
            "REFUND_COMPLETED");
    /** Ticket 36 A1: the Refunds to send queue filter. */
    static final String SEND_TAB = "?refund=APPROVED";
    /** Ticket 36 D7: the money date is an Asia/Dhaka calendar date. */
    static final ZoneId DHAKA = ZoneId.of("Asia/Dhaka");
    /** Synthetic reasons for accepted commands. */
    static final String REASON = "Box arrived damaged.";
    static final String DECISION = "Damage confirmed by photo.";
    static final String REJECTION = "Seal intact on delivery photo.";
    /** Section 4 log fixture: a payable total of at least ৳100.00 and the distinctive excess. */
    static final String LOG_TOTAL = "1040.00";
    static final String LOG_EXCESS = "4271.35";
    static final BigDecimal LOG_SECRET_FLOOR = new BigDecimal("100.00");

    /** A6: the customer {@code payment} keys and the {@code payment.refund} keys, in contract order. */
    static final List<String> CUSTOMER_PAYMENT_KEYS = List.of("paid", "refunded", "canRequestRefund", "refund");
    static final List<String> CUSTOMER_REFUND_KEYS = List.of("state", "amount", "reason", "decisionReason",
            "requestedAt", "earlierRejectionReason", "refundedOn");
    /** A7: the staff {@code payment} keys (Ticket 42's six, then Ticket 35's six) and the entry keys, in order. */
    static final List<String> STAFF_PAYMENT_KEYS = List.of("method", "state", "payable", "collected", "excess",
            "collections", "refunded", "openRefund", "refundable", "minApproval", "ownOrder", "refunds");
    static final List<String> REFUND_ENTRY_KEYS = List.of("id", "source", "state", "requestedAmount", "customerReason",
            "requestedAt", "approvedAmount", "decisionReason", "decidedBy", "decidedAt", "refund");
    /** Ticket 36 A5: the keys of an entry's {@code refund} object, in order. */
    static final List<String> REFUND_RECORD_KEYS = List.of("amount", "refundedOn", "reference", "note", "recordedBy",
            "recordedAt");
    /**
     * The account detail (Ticket 33) and tracked Order (Ticket 30) keys, with Ticket 38's {@code cancellation} after
     * {@code status} and {@code payment} after {@code delivery}.
     */
    static final List<String> ACCOUNT_DETAIL_KEYS = List.of("id", "trackingNumber", "status", "cancellation",
            "paymentMethod", "placedAt", "lines", "summary", "delivery", "payment");
    static final List<String> TRACKED_KEYS = ACCOUNT_DETAIL_KEYS.subList(1, ACCOUNT_DETAIL_KEYS.size());
    /** The staff detail's keys, with Ticket 39's {@code revision} and {@code revisions}. */
    private static final List<String> STAFF_DETAIL_KEYS = List.of("id", "trackingNumber", "version", "revision",
            "orderType", "status", "review", "payment", "placedAt", "lines", "summary", "delivery", "history",
            "revisions", "reviews", "deliveryPerson", "assignments", "cancellationRequest", "guestAccess");
    /** Keys no customer or guest {@code payment} may carry at any depth (A6: no id, no actor, no source). */
    static final List<String> CUSTOMER_FORBIDDEN_KEYS = List.of("id", "source", "actor", "decidedBy", "username",
            "requestedAmount", "approvedAmount", "customerReason", "collections", "refunds", "orderVersion",
            "reference", "note", "recordedBy", "recordedAt");
    private static final Pattern MONEY = Pattern.compile("[0-9]+\\.[0-9]{2}");
    private static final Pattern DATE = Pattern.compile("[0-9]{4}-[0-9]{2}-[0-9]{2}");
    private static final List<String> STAFF_STATES = List.of(PENDING, APPROVED, REJECTED, WITHDRAWN, COMPLETED);
    private static final List<String> CUSTOMER_STATES = List.of("REQUESTED", APPROVED, REJECTED, REFUNDED);
    private static final BigDecimal CENT = new BigDecimal("0.01");

    private final CodCollectionTestApi collections;
    private final DeliveryOutcomeTestApi outcomes;
    private final ManualReviewTestApi review;
    private final CheckoutApi checkout;
    private final DiscountTestApi api;

    RefundTestApi(CodCollectionTestApi collections, DeliveryOutcomeTestApi outcomes) {
        this.collections = collections;
        this.outcomes = outcomes;
        this.review = outcomes.dispatch().review();
        this.checkout = review.checkout();
        this.api = checkout.api();
    }

    CodCollectionTestApi collections() { return collections; }

    // ---- Paths and bodies (the only Q1 to Q4 seam) ----

    static String accountPath(Object orderId) { return ACCOUNT_ORDERS + "/" + orderId + "/refund-request"; }

    static String reviewPath(Object orderId) { return STAFF_ORDERS + "/" + orderId + "/refund/review"; }

    static String recordPath(Object orderId) { return STAFF_ORDERS + "/" + orderId + "/refund/record"; }

    static String tabQuery(int page) { return TAB + "&page=" + page; }

    static String sendTabQuery(int page) { return SEND_TAB + "&page=" + page; }

    /**
     * Ticket 36 A2 [Q1, Q2]: exactly {@code version}, {@code amount}, {@code refundedOn}, {@code reference} and
     * {@code note} (null is sent as JSON {@code null}), in contract order. The only record body builder.
     */
    static Map<String, Object> recordBody(long version, Object amount, Object refundedOn, Object reference,
                                          Object note) {
        var body = new LinkedHashMap<String, Object>();
        body.put("version", version);
        body.put("amount", amount);
        body.put("refundedOn", refundedOn);
        body.put("reference", reference);
        body.put("note", note);
        return body;
    }

    /** A synthetic receipt reference (never a real number), unique per call. */
    static String syntheticRefundReference() {
        return "Synthetic cash ref " + UUID.randomUUID().toString().substring(0, 6);
    }

    /** Asia/Dhaka today; never the machine zone. */
    static LocalDate dhakaToday() { return LocalDate.now(DHAKA); }

    /** The Asia/Dhaka calendar date of an instant. */
    static LocalDate dhakaDate(Instant instant) { return instant.atZone(DHAKA).toLocalDate(); }

    /** A check that needs "today" to hold across its whole run. */
    @FunctionalInterface
    interface DayCheck { void run(LocalDate today) throws Exception; }

    /**
     * Section 3 midnight guard: reads Asia/Dhaka today, runs the check with it, and fails as an environment block when
     * the day changed meanwhile.
     */
    static void withinDhakaDay(DayCheck check) throws Exception {
        LocalDate before = dhakaToday();
        try {
            check.run(before);
        } catch (AssertionError failed) {
            if (!before.equals(dhakaToday())) throw new AssertionError("crossed Asia/Dhaka midnight; rerun", failed);
            throw failed;
        }
        if (!before.equals(dhakaToday())) throw new AssertionError("crossed Asia/Dhaka midnight; rerun");
    }

    /** A2 [Q1, Q2]: exactly {@code reason}; the customer sends no amount. */
    static Map<String, Object> submitBody(Object reason) {
        var body = new LinkedHashMap<String, Object>();
        body.put("reason", reason);
        return body;
    }

    /**
     * A3 [Q3, Q4]: {@code version}, {@code outcome}, {@code amount} only when given (required for {@code APPROVE},
     * absent for {@code REJECT}) and {@code reason}, in contract order.
     */
    static Map<String, Object> reviewBody(long version, Object outcome, Object amount, Object reason) {
        var body = new LinkedHashMap<String, Object>();
        body.put("version", version);
        body.put("outcome", outcome);
        if (amount != null) body.put("amount", amount);
        body.put("reason", reason);
        return body;
    }

    static Map<String, Object> approveBody(long version, Object amount, Object reason) {
        return reviewBody(version, APPROVE, amount, reason);
    }

    static Map<String, Object> rejectBody(long version, Object reason) { return reviewBody(version, REJECT, null, reason); }

    /** A copy of {@code body} with {@code key} set (appended when new). */
    static Map<String, Object> with(Map<String, Object> body, String key, Object value) {
        var copy = new LinkedHashMap<>(body);
        copy.put(key, value);
        return copy;
    }

    /** A copy of {@code body} without {@code key}. */
    static Map<String, Object> without(Map<String, Object> body, String key) {
        var copy = new LinkedHashMap<>(body);
        copy.remove(key);
        return copy;
    }

    /**
     * Section 4 guard: an amount used as a log secret has at least three integer digits (≥ ৳100.00), so it cannot
     * occur inside a log timestamp by chance. Returns its scale-2 text.
     */
    static String logSecret(BigDecimal amount) {
        if (amount.compareTo(LOG_SECRET_FLOOR) < 0) {
            throw new IllegalArgumentException("A log-secret amount must be at least 100.00; use the log fixture");
        }
        return text(amount);
    }

    static String money(BigDecimal amount) { return amount.setScale(2, RoundingMode.UNNECESSARY).toPlainString(); }

    // ---- Commands ----

    HttpResponse<String> submit(CatalogTestApi.Actor actor, Object orderId, Object body) throws Exception {
        return api.send("POST", accountPath(orderId), actor, body);
    }

    HttpResponse<String> submit(CatalogTestApi.Actor actor, Object orderId, String reason) throws Exception {
        return submit(actor, orderId, submitBody(reason));
    }

    /** The guest submit with the cookie and a fresh CSRF pair (as the lookup); no cookie when null. */
    HttpResponse<String> submitGuest(String cookie, Object body) throws Exception {
        return api.application().send("POST", GUEST_REFUND, trackingHeaders(checkout.csrf(), cookie, true),
                body == null ? null : encode(body));
    }

    HttpResponse<String> submitGuest(String cookie, String reason) throws Exception {
        return submitGuest(cookie, submitBody(reason));
    }

    /** A lookup with the Order's guest password; asserts {@code 204} and returns the access cookie. */
    String guestCookie(ManualReviewTestApi.Placed order) throws Exception {
        assertThat(order.guest()).as("a guest Order").isTrue();
        var lookup = checkout.lookupGuest(order.tracking(), order.guestPassword());
        assertThat(lookup.statusCode()).as("guest lookup").isEqualTo(204);
        return CheckoutApi.accessCookie(lookup);
    }

    HttpResponse<String> review(CatalogTestApi.Actor actor, Object orderId, Object body) throws Exception {
        return api.send("POST", reviewPath(orderId), actor, body);
    }

    HttpResponse<String> approve(CatalogTestApi.Actor actor, Object orderId, long version, Object amount, String reason)
            throws Exception {
        return review(actor, orderId, approveBody(version, amount, reason));
    }

    HttpResponse<String> reject(CatalogTestApi.Actor actor, Object orderId, long version, String reason)
            throws Exception {
        return review(actor, orderId, rejectBody(version, reason));
    }

    /** Approves at the current version; asserts the {@code 200} staff detail and returns it. */
    Map<String, Object> approved(CatalogTestApi.Actor actor, String orderId, Object amount) throws Exception {
        long version = version(orderId);
        var shown = staffDetail(approve(actor, orderId, version, amount, DECISION));
        assertThat(shown).containsEntry("version", (int) version + 1);
        return shown;
    }

    /** Rejects at the current version with {@code reason}; asserts the {@code 200} staff detail and returns it. */
    Map<String, Object> rejected(CatalogTestApi.Actor actor, String orderId, String reason) throws Exception {
        long version = version(orderId);
        var shown = staffDetail(reject(actor, orderId, version, reason));
        assertThat(shown).containsEntry("version", (int) version + 1);
        return shown;
    }

    /** The record command with an explicit body (the only record request builder). */
    HttpResponse<String> recordRefund(CatalogTestApi.Actor actor, Object orderId, Object body) throws Exception {
        return api.send("POST", recordPath(orderId), actor, body);
    }

    /** The record command at the Order's current version with today's Dhaka date and a fresh reference. */
    HttpResponse<String> recordRefund(CatalogTestApi.Actor actor, String orderId, Object amount, Object note)
            throws Exception {
        return recordRefund(actor, orderId, recordBody(version(orderId), amount, dhakaToday().toString(),
                syntheticRefundReference(), note));
    }

    /**
     * Records at the current version; asserts the {@code 200} staff detail, the version up by one, and returns it.
     * The money date and reference are the caller's.
     */
    Map<String, Object> recordedRefund(CatalogTestApi.Actor actor, String orderId, Object amount, LocalDate refundedOn,
                                       String reference, String note) throws Exception {
        long version = version(orderId);
        var shown = staffDetail(recordRefund(actor, orderId, recordBody(version, amount, refundedOn.toString(),
                reference, note)));
        assertThat(shown).containsEntry("version", (int) version + 1);
        return shown;
    }

    /** {@link #recordedRefund} dated Dhaka today with a fresh synthetic reference. */
    Map<String, Object> recordedRefund(CatalogTestApi.Actor actor, String orderId, Object amount, String note)
            throws Exception {
        return recordedRefund(actor, orderId, amount, dhakaToday(), syntheticRefundReference(), note);
    }

    /** The raw Refunds tab page. */
    HttpResponse<String> tab(CatalogTestApi.Actor actor, int page) throws Exception {
        return checkout.staffQueue(actor, tabQuery(page));
    }

    /** Where the Order is in the Refunds tab ({@code {page, index}}), or null when absent. */
    int[] findRefund(CatalogTestApi.Actor actor, String orderId) throws Exception {
        return review.findInQueue(actor, TAB, orderId);
    }

    /** The raw Refunds to send queue page ({@code ?refund=APPROVED}). */
    HttpResponse<String> sendTab(CatalogTestApi.Actor actor, int page) throws Exception {
        return checkout.staffQueue(actor, sendTabQuery(page));
    }

    /** Where the Order is in the Refunds to send queue ({@code {page, index}}), or null when absent. */
    int[] findToSend(CatalogTestApi.Actor actor, String orderId) throws Exception {
        return review.findInQueue(actor, SEND_TAB, orderId);
    }

    /** A request with an explicit media type and raw body; no Bearer when {@code actor} is null. */
    HttpResponse<String> raw(CatalogTestApi.Actor actor, String path, String contentType, String body)
            throws Exception {
        return collections.raw(actor, path, contentType, body);
    }

    // ---- Builders ----

    /**
     * The staff member records {@code amount} (payable when null) at the current version with the Delivered minute;
     * asserts the {@code 200} staff detail with the Ticket 35 {@code payment} and returns it. A note is required when
     * the amount differs from the payable total (Ticket 42).
     */
    Map<String, Object> record(CatalogTestApi.Actor staff, String orderId, BigDecimal amount, String note)
            throws Exception {
        long version = version(orderId);
        BigDecimal sent = amount == null ? collections.payable(orderId) : amount;
        var shown = staffDetail(collections.recordCollection(staff, orderId, version, sent,
                collections.deliveredMinute(orderId), note));
        assertThat(shown).containsEntry("version", (int) version + 1);
        assertThat(object(shown.get("payment"))).containsEntry("collected", text(sent));
        return shown;
    }

    /** Voids the active collection at the current version; asserts the {@code 200} staff detail and returns it. */
    Map<String, Object> voided(CatalogTestApi.Actor staff, String orderId) throws Exception {
        long version = version(orderId);
        var shown = staffDetail(collections.voidCollection(staff, orderId, version, CodCollectionTestApi.REASON));
        assertThat(shown).containsEntry("version", (int) version + 1);
        return shown;
    }

    /** A plain Order Delivered by {@code assignee} and collected at the payable total by {@code staff}. */
    ManualReviewTestApi.Placed collected(CatalogTestApi.Actor customer, CatalogTestApi.Actor staff,
                                         DispatchTestApi.Person assignee) throws Exception {
        var order = collections.deliveredOrder(DispatchTestApi.Kind.PLAIN, customer, staff, assignee);
        record(staff, order.id(), null, null);
        return order;
    }

    /** The section 4 log fixture: payable exactly {@code total}, Delivered, not yet collected. */
    ManualReviewTestApi.Placed deliveredOfTotal(String total, CatalogTestApi.Actor customer, CatalogTestApi.Actor staff,
                                                DispatchTestApi.Person assignee) throws Exception {
        return collections.deliveredOrderOfTotal(total, customer, staff, assignee);
    }

    /** A collected Order and its pending customer request; {@code cookie} is set for a guest Order. */
    record Pending(ManualReviewTestApi.Placed order, String cookie, BigDecimal paid) {
        String id() { return order.id(); }
        boolean guest() { return order.guest(); }
    }

    /** {@link #pendingRequest(CatalogTestApi.Actor, CatalogTestApi.Actor, DispatchTestApi.Person, String)} at P. */
    Pending pendingRequest(CatalogTestApi.Actor customer, CatalogTestApi.Actor staff, DispatchTestApi.Person assignee)
            throws Exception {
        return pending(collected(customer, staff, assignee), staff);
    }

    /** As above on the log fixture (payable {@code total}). */
    Pending pendingRequest(CatalogTestApi.Actor customer, CatalogTestApi.Actor staff, DispatchTestApi.Person assignee,
                           String total) throws Exception {
        var order = deliveredOfTotal(total, customer, staff, assignee);
        record(staff, order.id(), null, null);
        return pending(order, staff);
    }

    /**
     * One accepted, asserted submit on a collected Order: {@code 200}, one {@code CUSTOMER}/{@code PENDING_REVIEW} row
     * of the collected amount, the version up by one, one {@code REFUND_REQUESTED} row.
     */
    Pending pending(ManualReviewTestApi.Placed order, CatalogTestApi.Actor staff) throws Exception {
        BigDecimal paid = collections.payable(order.id());
        long version = version(order.id());
        String cookie = null;
        Map<String, Object> answer;
        if (order.guest()) {
            cookie = guestCookie(order);
            answer = trackedBody(submitGuest(cookie, REASON));
        } else answer = accountBody(submit(order.customer(), order.id(), REASON));
        expectCustomer(customerPayment(answer), money(paid), false, "REQUESTED", null, REASON, null, null);
        assertThat(version(order.id())).as("one version bump").isEqualTo(version + 1);
        assertThat(refundRows(order.id())).singleElement().satisfies(row -> {
            assertThat(row.source()).isEqualTo(CUSTOMER);
            assertThat(row.state()).isEqualTo(PENDING);
            assertThat(row.requestedAmount()).isEqualTo(money(paid));
        });
        assertThat(events(order.id(), "REFUND_REQUESTED")).isOne();
        return new Pending(order, cookie, paid);
    }

    /** An approved, unrecorded request: the {@link Pending} builder, then one accepted, asserted approval of {@code amount}. */
    Pending approvedRequest(CatalogTestApi.Actor customer, CatalogTestApi.Actor staff, DispatchTestApi.Person assignee,
                            String amount) throws Exception {
        return approve(pendingRequest(customer, staff, assignee), staff, amount);
    }

    /** As above on the log fixture (payable {@code total}). */
    Pending approvedRequest(CatalogTestApi.Actor customer, CatalogTestApi.Actor staff, DispatchTestApi.Person assignee,
                            String total, String amount) throws Exception {
        return approve(pendingRequest(customer, staff, assignee, total), staff, amount);
    }

    /** One accepted approval of {@code amount} on a pending request: one {@code APPROVED} row, no Refund. */
    Pending approve(Pending pending, CatalogTestApi.Actor staff, String amount) throws Exception {
        approved(staff, pending.id(), amount);
        assertThat(openRequests(pending.id())).isOne();
        assertThat(refundRows(pending.id()).getLast().state()).isEqualTo(APPROVED);
        assertThat(completedSum(pending.id())).as("an approval is not a Refund (R1)").isEqualByComparingTo("0");
        return pending;
    }

    // ---- Customer and guest reads (A6) ----

    /** The account detail with the exact A6 {@code payment}. */
    Map<String, Object> account(CatalogTestApi.Actor customer, String orderId) throws Exception {
        return accountBody(checkout.detail(customer, orderId));
    }

    /** The guest {@code current} read with the exact A6 {@code payment}. */
    Map<String, Object> tracked(String cookie) throws Exception { return trackedBody(checkout.trackedOrder(cookie)); }

    /** The customer's or guest's own view of the Order (a fresh lookup for a guest). */
    Map<String, Object> customerView(ManualReviewTestApi.Placed order) throws Exception {
        return order.guest() ? tracked(guestCookie(order)) : account(order.customer(), order.id());
    }

    /** A {@code 200} account detail: Ticket 33's keys plus {@code cancellation} and {@code payment}, exact. */
    static Map<String, Object> accountBody(HttpResponse<String> response) {
        var body = answered(response);
        assertThat(body.keySet()).containsExactlyElementsOf(ACCOUNT_DETAIL_KEYS);
        customerPayment(body);
        return body;
    }

    /** A {@code 200} tracked Order: Ticket 30's keys plus {@code cancellation} and {@code payment}, exact. */
    static Map<String, Object> trackedBody(HttpResponse<String> response) {
        var body = answered(response);
        assertThat(body.keySet()).containsExactlyElementsOf(TRACKED_KEYS);
        customerPayment(body);
        return body;
    }

    private static Map<String, Object> answered(HttpResponse<String> response) {
        assertThat(response.statusCode()).as("customer answer status").isEqualTo(200);
        assertThat(response.headers().allValues("Cache-Control")).containsExactly("no-store");
        assertThat(response.headers().allValues("Set-Cookie")).isEmpty();
        return json(response);
    }

    /**
     * A4 consistency: exact keys; money strings; {@code refunded} always present and at most {@code paid};
     * {@code amount} ⇔ {@code APPROVED} or {@code REFUNDED}; {@code refundedOn} ⇔ {@code REFUNDED}; {@code decisionReason}
     * ⇔ {@code REJECTED}; {@code earlierRejectionReason} only with {@code REQUESTED} and {@code reason} null;
     * {@code canRequestRefund} only with {@code paid}, something left (paid - refunded) and no open request; no id,
     * actor, source, reference, note or recorder at any depth.
     */
    static Map<String, Object> customerPayment(Map<String, Object> body) {
        var payment = object(body.get("payment"));
        assertThat(payment).as("payment").isNotNull();
        assertThat(payment.keySet()).containsExactlyElementsOf(CUSTOMER_PAYMENT_KEYS);
        assertNoForbiddenKey(payment);
        if (payment.get("paid") != null) assertThat((String) payment.get("paid")).matches(MONEY);
        assertThat((String) payment.get("refunded")).as("refunded, always present").matches(MONEY);
        BigDecimal paid = payment.get("paid") == null ? null : new BigDecimal((String) payment.get("paid"));
        BigDecimal refunded = new BigDecimal((String) payment.get("refunded"));
        if (refunded.signum() > 0) {
            assertThat(paid).as("a refund needs a collection").isNotNull();
            assertThat(refunded).as("refunded at most paid").isLessThanOrEqualTo(paid);
        }
        assertThat(payment.get("canRequestRefund")).isInstanceOf(Boolean.class);
        var refund = object(payment.get("refund"));
        if (refund != null) {
            assertThat(refund.keySet()).containsExactlyElementsOf(CUSTOMER_REFUND_KEYS);
            assertThat((String) refund.get("state")).isIn(CUSTOMER_STATES);
            Instant.parse((String) refund.get("requestedAt"));
            boolean refundedState = REFUNDED.equals(refund.get("state"));
            assertThat(refund.get("amount") != null).as("amount exactly when APPROVED or REFUNDED")
                    .isEqualTo(APPROVED.equals(refund.get("state")) || refundedState);
            assertThat(refund.get("refundedOn") != null).as("refundedOn exactly when REFUNDED").isEqualTo(refundedState);
            if (refund.get("refundedOn") != null) {
                assertThat((String) refund.get("refundedOn")).as("refundedOn is a date").matches(DATE);
                LocalDate.parse((String) refund.get("refundedOn"));
            }
            if (refund.get("amount") != null) {
                assertThat((String) refund.get("amount")).matches(MONEY);
                BigDecimal shown = new BigDecimal((String) refund.get("amount"));
                if (refundedState) assertThat(shown).as("a Refund at most the refunded figure").isLessThanOrEqualTo(refunded);
                else if (paid != null) assertThat(shown).as("an approval at most paid - refunded")
                        .isLessThanOrEqualTo(paid.subtract(refunded));
            }
            assertThat(refund.get("decisionReason") != null).as("decisionReason exactly when REJECTED")
                    .isEqualTo(REJECTED.equals(refund.get("state")));
            if (refund.get("earlierRejectionReason") != null) {
                assertThat(refund).containsEntry("state", "REQUESTED").containsEntry("reason", null);
            }
        }
        if (Boolean.TRUE.equals(payment.get("canRequestRefund"))) {
            assertThat(payment.get("paid")).as("a request needs a collection").isNotNull();
            assertThat(paid.subtract(refunded).signum()).as("something left to refund").isPositive();
            assertThat(refund == null || REJECTED.equals(refund.get("state")) || REFUNDED.equals(refund.get("state")))
                    .as("no open request").isTrue();
        }
        return payment;
    }

    /** The exact customer {@code payment} values with nothing refunded yet ({@code refund} null when {@code state} is null). */
    static void expectCustomer(Map<String, Object> payment, String paid, boolean canRequestRefund, String state,
                               String amount, String reason, String decisionReason, String earlierRejectionReason) {
        expectCustomer(payment, paid, "0.00", canRequestRefund, state, amount, reason, decisionReason,
                earlierRejectionReason, null);
    }

    /** The exact customer {@code payment} values, Ticket 36's {@code refunded} and {@code refundedOn} included. */
    static void expectCustomer(Map<String, Object> payment, String paid, String refunded, boolean canRequestRefund,
                               String state, String amount, String reason, String decisionReason,
                               String earlierRejectionReason, String refundedOn) {
        assertThat(payment).containsEntry("paid", paid).containsEntry("refunded", refunded)
                .containsEntry("canRequestRefund", canRequestRefund);
        if (state == null) {
            assertThat(payment.get("refund")).as("refund").isNull();
            return;
        }
        var refund = object(payment.get("refund"));
        assertThat(refund).as("refund").isNotNull();
        assertThat(Arrays.asList(refund.get("state"), refund.get("amount"), refund.get("reason"),
                refund.get("decisionReason"), refund.get("earlierRejectionReason"), refund.get("refundedOn")))
                .containsExactly(state, amount, reason, decisionReason, earlierRejectionReason, refundedOn);
    }

    private static void assertNoForbiddenKey(Object value) {
        if (value instanceof Map<?, ?> map) {
            for (var entry : map.entrySet()) {
                assertThat(CUSTOMER_FORBIDDEN_KEYS).as("customer payment key").doesNotContain((String) entry.getKey());
                assertNoForbiddenKey(entry.getValue());
            }
        } else if (value instanceof List<?> list) list.forEach(RefundTestApi::assertNoForbiddenKey);
    }

    // ---- Staff reads (A7) ----

    Map<String, Object> staffDetail(CatalogTestApi.Actor actor, Object orderId) throws Exception {
        return staffDetail(checkout.staffDetail(actor, orderId));
    }

    /** A {@code 200} staff detail with the exact A7 {@code payment}. */
    static Map<String, Object> staffDetail(HttpResponse<String> response) {
        assertThat(response.statusCode()).as("staff detail status").isEqualTo(200);
        assertThat(response.headers().allValues("Cache-Control")).containsExactly("no-store");
        assertThat(response.headers().allValues("Set-Cookie")).isEmpty();
        var body = json(response);
        assertThat(body.keySet()).containsExactlyInAnyOrderElementsOf(STAFF_DETAIL_KEYS);
        staffPayment(body);
        return body;
    }

    /**
     * A5 consistency: exact keys in order; money strings; Ticket 42's figures; at most one open entry; entry fields
     * agree with the state ({@code COMPLETED} carries the approval columns as {@code APPROVED} does); {@code refund}
     * non-null exactly when {@code COMPLETED}, with its exact keys, {@code amount} at most {@code approvedAmount} and
     * {@code refundedOn} not after the Asia/Dhaka date of {@code recordedAt}; {@code refunded} the sum of the entries'
     * {@code refund.amount} and at most {@code collected}; {@code openRefund} and {@code refundable} as section 5.2;
     * {@code minApproval} non-null exactly while an entry is open: while pending 0.01, or the unreturned excess for a
     * {@code CUSTOMER} entry; while approved max(0.01, min(unreturned excess, approvedAmount)) from any source (Ticket 36
     * D5, D12); {@code ownOrder} a boolean; entries never carry {@code earlierRejectionReason}.
     */
    static Map<String, Object> staffPayment(Map<String, Object> detail) {
        var payment = object(detail.get("payment"));
        assertThat(payment.keySet()).containsExactlyElementsOf(STAFF_PAYMENT_KEYS);
        assertThat(payment.get("method")).isEqualTo("COD");
        for (String key : List.of("payable", "collected", "excess", "refunded", "openRefund", "refundable")) {
            assertThat((String) payment.get(key)).as(key).matches(MONEY);
        }
        assertThat(payment.get("payable")).isEqualTo(object(detail.get("summary")).get("total"));
        assertThat(payment.get("ownOrder")).as("ownOrder").isInstanceOf(Boolean.class);
        for (var entry : items(payment, "collections")) {
            assertThat(entry.keySet()).containsExactlyElementsOf(CodCollectionTestApi.ENTRY_KEYS);
        }
        BigDecimal collected = amount(payment, "collected");
        BigDecimal refunded = amount(payment, "refunded");
        BigDecimal unreturned = amount(payment, "excess").subtract(refunded).max(BigDecimal.ZERO);
        BigDecimal cap = collected.subtract(refunded).max(BigDecimal.ZERO);
        BigDecimal open = BigDecimal.ZERO;
        BigDecimal recorded = BigDecimal.ZERO;
        int openEntries = 0;
        Map<String, Object> openEntry = null;
        for (var entry : items(payment, "refunds")) {
            assertThat(entry.keySet()).containsExactlyElementsOf(REFUND_ENTRY_KEYS);
            assertThat((String) entry.get("state")).isIn(STAFF_STATES);
            assertThat((String) entry.get("source")).isIn(CUSTOMER, EXCESS);
            assertThat((String) entry.get("requestedAmount")).matches(MONEY);
            Instant.parse((String) entry.get("requestedAt"));
            String state = (String) entry.get("state");
            boolean approvedLike = APPROVED.equals(state) || COMPLETED.equals(state);
            assertThat(entry.get("customerReason") != null).as("customer reason exactly for CUSTOMER")
                    .isEqualTo(CUSTOMER.equals(entry.get("source")));
            assertThat(entry.get("decidedAt") != null).as("decided exactly when not pending")
                    .isEqualTo(!PENDING.equals(state));
            if (entry.get("decidedAt") != null) Instant.parse((String) entry.get("decidedAt"));
            assertThat(entry.get("approvedAmount") != null).as("approved amount exactly when APPROVED or COMPLETED")
                    .isEqualTo(approvedLike);
            assertThat(entry.get("decisionReason") != null).as("decision reason exactly when approved or REJECTED")
                    .isEqualTo(approvedLike || REJECTED.equals(state));
            if (WITHDRAWN.equals(state)) assertThat(entry.get("source")).isEqualTo(EXCESS);
            var record = object(entry.get("refund"));
            assertThat(record != null).as("refund exactly when COMPLETED").isEqualTo(COMPLETED.equals(state));
            if (record != null) recorded = recorded.add(refundRecord(entry, record));
            if (PENDING.equals(state)) {
                openEntries++;
                openEntry = entry;
                open = new BigDecimal((String) entry.get("requestedAmount")).min(cap);
            } else if (APPROVED.equals(state)) {
                openEntries++;
                openEntry = entry;
                assertThat((String) entry.get("approvedAmount")).matches(MONEY);
                open = new BigDecimal((String) entry.get("approvedAmount"));
            }
        }
        assertThat(openEntries).as("at most one open request").isLessThanOrEqualTo(1);
        assertThat(refunded).as("refunded is the sum of the Refunds").isEqualByComparingTo(recorded);
        assertThat(refunded).as("refunded at most collected").isLessThanOrEqualTo(collected);
        assertThat(payment.get("openRefund")).as("openRefund (5.2)").isEqualTo(text(open));
        assertThat(payment.get("refundable")).as("refundable (5.2)")
                .isEqualTo(text(collected.subtract(refunded).subtract(open).max(BigDecimal.ZERO)));
        if (openEntry == null) assertThat(payment.get("minApproval")).as("minApproval without an open entry").isNull();
        else {
            assertThat((String) payment.get("minApproval")).as("minApproval with an open entry").matches(MONEY);
            BigDecimal floor = new BigDecimal((String) payment.get("minApproval"));
            if (APPROVED.equals(openEntry.get("state"))) {
                BigDecimal approvedAmount = new BigDecimal((String) openEntry.get("approvedAmount"));
                assertThat(floor).as("minApproval while APPROVED: the record floor (D5)")
                        .isEqualByComparingTo(CENT.max(unreturned.min(approvedAmount)));
            } else {
                assertThat(floor).as("minApproval at least 0.01").isGreaterThanOrEqualTo(CENT);
                assertThat(floor).as("minApproval at most max(0.01, cap)").isLessThanOrEqualTo(cap.max(CENT));
                if (floor.compareTo(CENT) != 0) {
                    assertThat(openEntry.get("source")).isEqualTo(CUSTOMER);
                    assertThat(floor).as("the unreturned excess (D12)").isEqualByComparingTo(unreturned);
                }
            }
        }
        return payment;
    }

    /** One {@code refund} object's exact keys and rules; returns its amount. */
    private static BigDecimal refundRecord(Map<String, Object> entry, Map<String, Object> record) {
        assertThat(record.keySet()).containsExactlyElementsOf(REFUND_RECORD_KEYS);
        assertThat((String) record.get("amount")).matches(MONEY);
        BigDecimal amount = new BigDecimal((String) record.get("amount"));
        assertThat(amount).as("a Refund is positive").isPositive();
        assertThat(amount).as("refund.amount at most approvedAmount")
                .isLessThanOrEqualTo(new BigDecimal((String) entry.get("approvedAmount")));
        assertThat((String) record.get("refundedOn")).as("refundedOn is a date").matches(DATE);
        LocalDate refundedOn = LocalDate.parse((String) record.get("refundedOn"));
        Instant recordedAt = Instant.parse((String) record.get("recordedAt"));
        assertThat(refundedOn).as("refundedOn not after the Dhaka date of recordedAt")
                .isBeforeOrEqualTo(dhakaDate(recordedAt));
        String reference = (String) record.get("reference");
        assertThat(reference).as("reference").isNotBlank();
        assertThat(reference.length()).as("reference length").isLessThanOrEqualTo(100);
        if (record.get("note") != null) {
            assertThat((String) record.get("note")).as("note").isNotBlank();
            assertThat(((String) record.get("note")).length()).as("note length").isLessThanOrEqualTo(500);
        }
        if (amount.compareTo(new BigDecimal((String) entry.get("approvedAmount"))) < 0) {
            assertThat(record.get("note")).as("a short Refund carries its note").isNotNull();
        }
        return amount;
    }

    /** The staff payment's Ticket 35 figures: refunded, openRefund, refundable, minApproval, ownOrder. */
    static List<Object> figures(Map<String, Object> detail) {
        var payment = object(detail.get("payment"));
        return Arrays.asList(payment.get("refunded"), payment.get("openRefund"), payment.get("refundable"),
                payment.get("minApproval"), payment.get("ownOrder"));
    }

    /** The staff payment's {@code refunds} entries, oldest first. */
    static List<Map<String, Object>> refunds(Map<String, Object> detail) {
        return items(object(detail.get("payment")), "refunds");
    }

    private static BigDecimal amount(Map<String, Object> payment, String key) {
        return new BigDecimal((String) payment.get(key));
    }

    // ---- SQL by Order id ----

    long version(String orderId) throws SQLException { return review.version(orderId); }

    /** One {@code refund_requests} row as stored; reasons are compared by equality or length only. */
    record RefundRow(String id, String source, String state, String requestedAmount, String customerReason,
                     Instant requestedAt, long orderVersion, boolean hasRequestId, String approvedAmount,
                     String decisionReason, String decidedBy, Instant decidedAt, Long decidedOrderVersion) {
        @Override public String toString() { return "RefundRow[" + source + ", " + state + "]"; }
    }

    /** Every request of the Order, oldest first by {@code order_version} (D20). */
    List<RefundRow> refundRows(String orderId) throws SQLException {
        return api.database().query("SELECT r.id::text, r.source, r.state, r.requested_amount::text, "
                + "r.customer_reason, r.requested_at, r.order_version, r.request_id IS NOT NULL, "
                + "r.approved_amount::text, r.decision_reason, u.username, r.decided_at, r.decided_order_version "
                + "FROM refund_requests r LEFT JOIN users u ON u.id = r.decided_by_user_id "
                + "WHERE r.order_id = ?::uuid ORDER BY r.order_version",
                row -> new RefundRow(row.getString(1), row.getString(2), row.getString(3), row.getString(4),
                        row.getString(5), row.getObject(6, OffsetDateTime.class).toInstant(), row.getLong(7),
                        row.getBoolean(8), row.getString(9), row.getString(10), row.getString(11),
                        instant(row.getObject(12, OffsetDateTime.class)), row.getObject(13, Long.class)), orderId);
    }

    /** Open ({@code PENDING_REVIEW} or {@code APPROVED}) requests of the Order. */
    long openRequests(String orderId) throws SQLException {
        return api.database().single("SELECT count(*) FROM refund_requests WHERE order_id = ?::uuid "
                + "AND state IN ('PENDING_REVIEW', 'APPROVED')", Long.class, orderId);
    }

    /** Every {@code refund_requests} row of the Order as text, for equality checks. */
    List<String> refundText(String orderId) throws SQLException {
        return api.database().query("SELECT r::text FROM refund_requests r WHERE order_id = ?::uuid ORDER BY r::text",
                row -> "refund_requests|" + row.getString(1), orderId);
    }

    /**
     * Everything a Ticket 37 to 42 or 35 command may write for this Order, as text: equal means nothing written.
     * {@code CodCollectionTestApi.written} carries the {@code refund_requests} rows since W21 (a record above the total
     * opens one), so they are not added twice.
     */
    List<String> written(String orderId) throws SQLException {
        var rows = new ArrayList<>(collections.written(orderId));
        rows.addAll(api.database().query("SELECT r::text FROM refunds r WHERE order_id = ?::uuid ORDER BY r::text",
                row -> "refunds|" + row.getString(1), orderId));
        return rows;
    }

    /** One {@code refunds} row as stored (Ticket 36); the reference and note are compared by equality or length only. */
    record RefundRecord(String id, String refundRequestId, String amount, LocalDate refundedOn, String reference,
                        String note, String recordedBy, Instant recordedAt, long orderVersion, boolean hasRequestId) {
        @Override public String toString() { return "RefundRecord[" + amount + ", " + refundedOn + "]"; }
    }

    /** Every Refund of the Order, oldest first by {@code order_version}. */
    List<RefundRecord> refundRecords(String orderId) throws SQLException {
        return api.database().query("SELECT f.id::text, f.refund_request_id::text, f.amount::text, f.refunded_on, "
                + "f.reference, f.note, u.username, f.recorded_at, f.order_version, f.request_id IS NOT NULL "
                + "FROM refunds f LEFT JOIN users u ON u.id = f.recorded_by_user_id "
                + "WHERE f.order_id = ?::uuid ORDER BY f.order_version",
                row -> new RefundRecord(row.getString(1), row.getString(2), row.getString(3),
                        row.getObject(4, LocalDate.class), row.getString(5), row.getString(6), row.getString(7),
                        row.getObject(8, OffsetDateTime.class).toInstant(), row.getLong(9), row.getBoolean(10)),
                orderId);
    }

    /** R: the sum of the Order's Refunds (never an approval, R1). */
    BigDecimal completedSum(String orderId) throws SQLException {
        return api.database().single("SELECT COALESCE(SUM(amount), 0) FROM refunds WHERE order_id = ?::uuid",
                BigDecimal.class, orderId);
    }

    /** Moves the Order's Delivered status change and collection {@code days} back (as IT-35-01i). */
    void moveCollectionBack(String orderId, int days) throws SQLException {
        assertThat(api.database().update("UPDATE order_status_changes SET occurred_at = occurred_at - make_interval(days => ?) "
                + "WHERE order_id = ?::uuid AND to_status = 'DELIVERED'", days, orderId)).isOne();
        assertThat(api.database().update("UPDATE cod_collections SET collected_at = collected_at - make_interval(days => ?), "
                + "recorded_at = recorded_at - make_interval(days => ?) WHERE order_id = ?::uuid", days, days, orderId))
                .isOne();
    }

    /** The active collection's {@code collected_at} as an Asia/Dhaka date. */
    LocalDate collectionDhakaDate(String orderId) throws SQLException {
        return dhakaDate(collections.activeRows(orderId).getFirst().collectedAt());
    }

    /**
     * Section 4 R1 fingerprint: the Order's collection rows, status, status history and money columns with its lines.
     * Identical before a submit, after it and after a review; the version is asserted separately (D4).
     */
    List<String> collectedMoney(String orderId) throws SQLException {
        var rows = new ArrayList<>(collections.collectionText(orderId));
        rows.add("status|" + collections.status(orderId));
        outcomes.statusEvents(orderId).forEach(event -> rows.add("history|" + event.transition() + "|"
                + event.orderVersion() + "|" + event.at()));
        rows.addAll(collections.totals(orderId));
        return rows;
    }

    /** One refund outbox row: its type and request link, oldest first. */
    record RefundEvent(String type, String refundRequestId) {}

    List<RefundEvent> outboxRefundEvents(String orderId) throws SQLException {
        return api.database().query("SELECT event_type, refund_request_id::text FROM outbox_events "
                + "WHERE order_id = ?::uuid AND event_type LIKE 'REFUND_%' ORDER BY created_at, id",
                row -> new RefundEvent(row.getString(1), row.getString(2)), orderId);
    }

    /** How many {@code type} outbox rows the Order holds. */
    int events(String orderId, String type) throws SQLException {
        return api.database().single("SELECT count(*) FROM outbox_events WHERE order_id = ?::uuid AND event_type = ?",
                Long.class, orderId, type).intValue();
    }

    /** All refund outbox rows of the Order. */
    int refundEvents(String orderId) throws SQLException { return outboxRefundEvents(orderId).size(); }

    private static Instant instant(OffsetDateTime time) { return time == null ? null : time.toInstant(); }
}
