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
import java.net.http.HttpResponse;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static bd.mediwish.catalog.CodCollectionTestApi.NOTE;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.catalog.RefundTestApi.APPROVED;
import static bd.mediwish.catalog.RefundTestApi.CUSTOMER;
import static bd.mediwish.catalog.RefundTestApi.DECISION;
import static bd.mediwish.catalog.RefundTestApi.EXCESS;
import static bd.mediwish.catalog.RefundTestApi.PENDING;
import static bd.mediwish.catalog.RefundTestApi.REASON;
import static bd.mediwish.catalog.RefundTestApi.REJECTED;
import static bd.mediwish.catalog.RefundTestApi.REJECTION;
import static bd.mediwish.catalog.RefundTestApi.accountBody;
import static bd.mediwish.catalog.RefundTestApi.accountPath;
import static bd.mediwish.catalog.RefundTestApi.approveBody;
import static bd.mediwish.catalog.RefundTestApi.customerPayment;
import static bd.mediwish.catalog.RefundTestApi.expectCustomer;
import static bd.mediwish.catalog.RefundTestApi.figures;
import static bd.mediwish.catalog.RefundTestApi.money;
import static bd.mediwish.catalog.RefundTestApi.rejectBody;
import static bd.mediwish.catalog.RefundTestApi.reviewPath;
import static bd.mediwish.catalog.RefundTestApi.submitBody;
import static bd.mediwish.catalog.RefundTestApi.trackedBody;
import static bd.mediwish.catalog.RefundTestApi.with;
import static bd.mediwish.catalog.RefundTestApi.without;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 35 IT-35-01, IT-35-03b and IT-35-05 (AC1 to AC4, AC6; implementation plan A1 to A8, C1 to C14, C23, C27, C32)
 * on real PostgreSQL: the account and guest submit (exact A6 answers, one {@code CUSTOMER} request of the collected
 * amount, one version bump, one {@code REFUND_REQUESTED} row), a replaced guest password, nothing refundable
 * ({@code 409}), the staff reads (A7 figures, {@code ownOrder}), approve all and part with the bounds, reject and ask
 * again, no collected money moved, the customer projections with no id, actor or source and no guest secret, the reason
 * rules and literal markup, no time limit and a pending account closure, the A4 check order with one 404 body, the
 * Refunds tab ({@code ?refund=PENDING}), no pending request ({@code 409}) and no self-review (C32, Q13(b)). Every
 * refusal writes nothing and is paired with an accepted command. The denied-path matrix, body limits, media types and
 * path forms are in {@link RouteAccessIT}, the body shapes in the request unit tests, the logs in
 * {@link RefundRecordIT}.
 */
@Tag("integration")
@DisplayName("IT-35-01 refund contract (@cross-03-35, @cross-08-35, @cross-25-35, @cross-30-35, @cross-33-35, "
        + "@cross-34-35, @cross-42-35, @cross-45-35)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class RefundRequestIT {
    private static final String JSON = "application/json";
    private static final String MARKUP = "<img src=x onerror=alert(1)> & \"quoted\"";
    /** Keys no customer payment may carry. */
    private static final Set<String> STAFF_KEYS = Set.of("username", "actor", "decidedBy", "source", "customerUserId",
            "guestBinding", "reference", "note", "recordedBy", "recordedAt");

    private DiscountTestApi api;
    private CheckoutApi checkout;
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
        checkout = new CheckoutApi(api);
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

    // IT-35-01a, d: account submit, read by Moderator and Admin
    @Test
    @Tag("contract")
    void anAccountSubmitOpensOneCustomerRequestOfTheCollectedAmount() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(true).actor();
        String id = refunds.collected(k, moderator, d1).id();
        String paid = money(collections.payable(id));
        var money = refunds.collectedMoney(id);
        long version = refunds.version(id);

        var response = refunds.submit(k, id, "  " + REASON + "  ");
        var body = accountBody(response);
        assertThat(response.headers().firstValue("X-Request-ID")).isPresent();
        expectCustomer(customerPayment(body), paid, false, "REQUESTED", null, REASON, null, null);
        var row = refunds.refundRows(id).getFirst();
        assertThat(refunds.refundRows(id)).hasSize(1);
        assertThat(List.of(row.source(), row.state(), row.requestedAmount(), row.customerReason()))
                .containsExactly(CUSTOMER, PENDING, paid, REASON);
        assertThat(row.orderVersion()).isEqualTo(version + 1);
        assertThat(row.decidedAt()).isNull();
        assertThat(refunds.version(id)).isEqualTo(version + 1);
        assertThat(refunds.outboxRefundEvents(id))
                .containsExactly(new RefundTestApi.RefundEvent("REFUND_REQUESTED", row.id()));
        assertThat(refunds.collectedMoney(id)).as("R1: no collected money moved").isEqualTo(money);

        var staff = refunds.staffDetail(moderator, id);
        assertThat(figures(staff)).containsExactly("0.00", paid, "0.00", "0.01", false);
        assertThat(RefundTestApi.refunds(staff)).singleElement().satisfies(entry -> assertThat(entry)
                .containsEntry("id", row.id()).containsEntry("source", CUSTOMER).containsEntry("state", PENDING)
                .containsEntry("requestedAmount", paid).containsEntry("customerReason", REASON)
                .containsEntry("decidedBy", null));
        assertBothStaffReadTheSame(id, staff);
    }

    // IT-35-01b, d, IT-35-03b, IT-35-05: guest submit, its repeat and the cookie of a replaced password
    @Test
    @Tag("contract")
    @Tag("regression")
    @Tag("security")
    void aGuestSubmitThroughTrackingOpensTheSameRequest() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var order = refunds.collected(null, moderator, d1);
        String paid = money(collections.payable(order.id()));
        long version = refunds.version(order.id());
        var money = refunds.collectedMoney(order.id());
        String cookie = refunds.guestCookie(order);

        var body = trackedBody(refunds.submitGuest(cookie, REASON));
        expectCustomer(customerPayment(body), paid, false, "REQUESTED", null, REASON, null, null);
        assertThat(refunds.tracked(cookie).get("payment")).isEqualTo(body.get("payment"));
        assertThat(refunds.refundRows(order.id())).singleElement()
                .satisfies(row -> assertThat(row.source()).isEqualTo(CUSTOMER));
        assertThat(refunds.version(order.id())).isEqualTo(version + 1);
        assertThat(refunds.events(order.id(), "REFUND_REQUESTED")).isOne();
        assertThat(refunds.collectedMoney(order.id())).as("after guest submit").isEqualTo(money);

        var staff = refunds.staffDetail(moderator, order.id());
        assertThat(figures(staff)).containsExactly("0.00", paid, "0.00", "0.01", false);
        assertThat(RefundTestApi.refunds(staff)).singleElement()
                .satisfies(entry -> assertThat(entry).containsEntry("customerReason", REASON));
        assertBothStaffReadTheSame(order.id(), staff);

        var rows = refunds.refundRows(order.id());
        expectCustomer(customerPayment(trackedBody(refunds.submitGuest(cookie, "A repeat changes nothing."))), paid,
                false, "REQUESTED", null, REASON, null, null);
        assertThat(refunds.refundRows(order.id())).as("the same request").isEqualTo(rows);
        assertThat(refunds.version(order.id())).as("a repeat does not bump").isEqualTo(version + 1);
        assertThat(refunds.events(order.id(), "REFUND_REQUESTED")).as("no second notice").isOne();

        assertThat(api.database().update("UPDATE orders SET guest_credential_version = guest_credential_version + 1 "
                + "WHERE id = ?::uuid", order.id())).isOne();
        var before = refunds.written(order.id());
        assertError(refunds.submitGuest(cookie, REASON), 401, "AUTHENTICATION_REQUIRED");
        assertThat(refunds.written(order.id())).as("replaced password: nothing written").isEqualTo(before);
    }

    // IT-35-01c: nothing refundable (AC1)
    @Test
    @Tag("contract")
    void nothingRefundableIsStaleAndWritesNothing() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        var guests = new ArrayList<>(collections.ordersByStatus(moderator, d1).values());
        guests.add(collections.deliveredOrder(PLAIN, null, moderator, d1));
        for (var order : guests) {
            String cookie = refunds.guestCookie(order);
            var before = refunds.written(order.id());
            assertError(refunds.submitGuest(cookie, REASON), 409, "STALE_UPDATE");
            assertThat(refunds.written(order.id())).as("guest %s: nothing written", order.tracking()).isEqualTo(before);
            expectCustomer(customerPayment(refunds.tracked(cookie)), null, false, null, null, null, null, null);
        }
        var placed = review.plain(k);
        var delivered = collections.deliveredOrder(PLAIN, k, moderator, d1);
        var voided = refunds.collected(k, moderator, d1);
        refunds.voided(moderator, voided.id());
        for (var order : List.of(placed, delivered, voided)) {
            var before = refunds.written(order.id());
            assertError(refunds.submit(k, order.id(), REASON), 409, "STALE_UPDATE");
            assertThat(refunds.written(order.id())).isEqualTo(before);
            expectCustomer(customerPayment(refunds.account(k, order.id())), null, false, null, null, null, null, null);
        }
        refunds.pendingRequest(k, moderator, d1);                                             // positive control
    }

    // IT-35-01e, IT-35-03b, IT-35-05: approve all; no collected money moves; nothing of the staff reaches the customer
    @Test
    @Tag("contract")
    @Tag("regression")
    @Tag("security")
    void approvingTheWholeAmountIsRecordedAndMovesNoMoney() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        String id = refunds.collected(k, moderator, d1).id();
        String paid = money(collections.payable(id));
        var total = collections.collectionTotal();
        var money = refunds.collectedMoney(id);
        long submitted = refunds.version(id);
        accountBody(refunds.submit(k, id, REASON));
        assertThat(refunds.collectedMoney(id)).as("after submit").isEqualTo(money);
        long version = refunds.version(id);
        assertThat(version).isEqualTo(submitted + 1);

        var shown = refunds.staffDetail(refunds.approve(moderator, id, version, paid, DECISION));
        assertThat(shown).containsEntry("version", (int) version + 1);
        assertThat(RefundTestApi.refunds(shown)).singleElement().satisfies(entry -> {
            assertThat(entry).containsEntry("state", APPROVED).containsEntry("approvedAmount", paid)
                    .containsEntry("decisionReason", DECISION).containsEntry("decidedBy", moderator.username());
            assertThat(entry.get("decidedAt")).isNotNull();
        });
        assertThat(figures(shown)).containsExactly("0.00", paid, "0.00", "0.01", false);
        assertThat(refunds.refundRows(id).getFirst().decidedOrderVersion()).isEqualTo(version + 1);
        assertThat(refunds.version(id)).isEqualTo(version + 1);
        assertThat(refunds.findRefund(moderator, id)).as("leaves the Refunds tab").isNull();
        assertThat(refunds.collectedMoney(id)).as("R1: approval is not a Refund").isEqualTo(money);
        assertThat(collections.collectionTotal()).as("no collection inserted or changed").isEqualTo(total);

        var response = checkout.detail(k, id);
        var payment = customerPayment(accountBody(response));
        expectCustomer(payment, paid, false, APPROVED, paid, REASON, null, null);
        assertThat(DispatchTestApi.keys(payment)).doesNotContainAnyElementsOf(STAFF_KEYS);
        assertOmits(response, List.of(moderator.username(), "COLLECTION_EXCESS", "CUSTOMER"));
    }

    // IT-35-01f: approve part; bounds; the outstanding identity; a submit while approved returns it
    @Test
    @Tag("contract")
    @Tag("regression")
    void partialApprovalsKeepToTheBoundsAndTheOutstandingIdentity() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        var a2 = refunds.pendingRequest(k, moderator, d1);
        BigDecimal paid = a2.paid();
        for (String amount : List.of("0.00", "0", money(paid.add(new BigDecimal("0.01"))))) {
            long version = refunds.version(a2.id());
            var before = refunds.written(a2.id());
            assertError(refunds.approve(moderator, a2.id(), version, amount, DECISION), 400, "INVALID_REQUEST");
            assertThat(refunds.written(a2.id())).as("amount %s: nothing written", amount).isEqualTo(before);
        }
        var a3 = refunds.pendingRequest(k, moderator, d1);
        assertThat(RefundTestApi.refunds(refunds.approved(moderator, a3.id(), "0.01")).getFirst())
                .containsEntry("approvedAmount", "0.01");
        var a5 = refunds.pendingRequest(k, moderator, d1);
        assertThat(RefundTestApi.refunds(refunds.approved(moderator, a5.id(), "1")).getFirst())
                .containsEntry("approvedAmount", "1.00");

        String part = money(paid.subtract(BigDecimal.TEN));
        var shown = refunds.approved(moderator, a2.id(), part);
        assertThat(figures(shown)).as("approved ≤ C; refundable = C − R − O")
                .containsExactly("0.00", part, "10.00", "0.01", false);

        long version = refunds.version(a2.id());
        var rows = refunds.refundRows(a2.id());
        expectCustomer(customerPayment(accountBody(refunds.submit(k, a2.id(), "Another reason."))), money(paid), false,
                APPROVED, part, REASON, null, null);
        assertThat(refunds.refundRows(a2.id())).as("no new row").isEqualTo(rows);
        assertThat(refunds.version(a2.id())).isEqualTo(version);
    }

    // IT-35-01g, IT-35-03b, IT-35-05: reject, ask again; no money moves; no staff name and no guest secret
    @Test
    @Tag("contract")
    @Tag("regression")
    @Tag("security")
    void aRejectedGuestMayAskAgain() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var pending = refunds.pendingRequest(null, moderator, d1);
        String id = pending.id();
        String paid = money(pending.paid());
        var total = collections.collectionTotal();
        var money = refunds.collectedMoney(id);
        long version = refunds.version(id);
        refunds.rejected(admin, id, REJECTION);
        assertThat(refunds.collectedMoney(id)).as("after reject").isEqualTo(money);
        assertThat(refunds.version(id)).isEqualTo(version + 1);
        assertThat(collections.collectionTotal()).as("no collection inserted or changed").isEqualTo(total);

        String binding = api.database().single("SELECT guest_binding_hash FROM orders WHERE id = ?::uuid",
                String.class, id);
        String verifier = api.database().single("SELECT guest_password_verifier FROM orders WHERE id = ?::uuid",
                String.class, id);
        var secrets = List.of(binding, verifier, pending.order().guestPassword());
        var response = checkout.trackedOrder(pending.cookie());
        var payment = customerPayment(trackedBody(response));
        expectCustomer(payment, paid, true, REJECTED, null, REASON, REJECTION, null);
        assertThat(DispatchTestApi.keys(payment)).doesNotContainAnyElementsOf(STAFF_KEYS);
        assertOmits(response, List.of(admin.username()));
        assertOmits(response, secrets);
        assertOmits(checkout.staffDetail(moderator, id), secrets);
        var first = refunds.refundRows(id).getFirst();

        expectCustomer(customerPayment(trackedBody(refunds.submitGuest(pending.cookie(), "Still damaged."))), paid,
                false, "REQUESTED", null, "Still damaged.", null, null);
        var rows = refunds.refundRows(id);
        assertThat(rows).hasSize(2);
        assertThat(rows.getFirst()).as("the first request unchanged").isEqualTo(first);
        assertThat(rows.getLast().state()).isEqualTo(PENDING);
        assertThat(refunds.events(id, "REFUND_REQUESTED")).isEqualTo(2);
    }

    // IT-35-01h, IT-35-05: reason rules, strip() first; one wrong body of each kind; markup stays literal
    @Test
    @Tag("contract")
    @Tag("security")
    void reasonsAreCheckedAfterStripping() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        String id = refunds.collected(k, moderator, d1).id();
        var before = refunds.written(id);
        for (Object reason : new Object[]{"", "   ", "x".repeat(501), "  " + "x".repeat(501) + " ", "a\rb", "a\tb",
                "a\u0000b", null, 7}) {
            assertError(refunds.submit(k, id, submitBody(reason)), 400, "INVALID_REQUEST");
        }
        // A lone surrogate survives only as a JSON escape; a Java string would reach the server as "a?b".
        assertError(refunds.raw(k, accountPath(id), JSON, "{\"reason\":\"a\\uD800b\"}"), 400, "INVALID_REQUEST");
        assertError(refunds.raw(k, accountPath(id), JSON, ""), 400, "INVALID_REQUEST");
        // One additional field and one body that is no object; the other shapes are in OrderHistoryRequestsTest.
        for (var refused : List.of(refunds.submit(k, id, with(submitBody(REASON), "amount", "1.00")),
                refunds.raw(k, accountPath(id), JSON, "\"" + REASON + "\""))) {
            assertError(refused, 400, "INVALID_REQUEST");
            assertOmits(refused, List.of(REASON));
        }
        assertThat(refunds.written(id)).as("nothing written").isEqualTo(before);

        accountBody(refunds.submit(k, id, "First line\nsecond line"));
        assertThat(refunds.refundRows(id).getFirst().customerReason()).isEqualTo("First line\nsecond line");
        String longest = "r".repeat(500);
        String other = refunds.collected(k, moderator, d1).id();
        accountBody(refunds.submit(k, other, "  " + longest + "  "));
        assertThat(refunds.refundRows(other).getFirst().customerReason()).as("stored stripped").isEqualTo(longest);

        long version = refunds.version(other);
        var reviewBefore = refunds.written(other);
        var approve = approveBody(version, "1.00", DECISION);
        var reject = rejectBody(version, REJECTION);
        // Each rule of the reason and one wrong body of each kind; the other shapes are in StaffOrderRequestsTest.
        var refusals = new ArrayList<HttpResponse<String>>();
        for (var bad : List.of(without(reject, "reason"), with(reject, "reason", "   "),
                with(reject, "reason", "x".repeat(501)), with(approve, "reason", "a\u0007b"), without(approve, "version"),
                with(approve, "outcome", "CANCEL"), with(approve, "amount", 1), with(reject, "amount", "1.00"),
                without(approve, "amount"))) {
            refusals.add(refunds.review(moderator, other, bad));
        }
        refusals.add(refunds.raw(moderator, reviewPath(other), JSON, "{\"version\":" + version
                + ",\"outcome\":\"APPROVE\",\"amount\":\"1.00\",\"reason\":\"a\\uD800b\"}"));
        for (var refused : refusals) {
            assertError(refused, 400, "INVALID_REQUEST");
            assertOmits(refused, List.of(DECISION, REJECTION));
        }
        assertThat(refunds.written(other)).isEqualTo(reviewBefore);
        refunds.staffDetail(refunds.reject(moderator, other, version, "d".repeat(500)));

        // Markup of a customer and of a staff member is stored and shown as typed.
        String markup = refunds.collected(k, moderator, d1).id();
        accountBody(refunds.submit(k, markup, MARKUP));
        assertThat(refunds.refundRows(markup).getFirst().customerReason()).as("stored literally").isEqualTo(MARKUP);
        assertThat(RefundTestApi.refunds(refunds.staffDetail(moderator, markup)).getFirst())
                .containsEntry("customerReason", MARKUP);
        assertThat(object(customerPayment(refunds.account(k, markup)).get("refund"))).containsEntry("reason", MARKUP);
        var shown = refunds.rejected(moderator, markup, MARKUP);
        assertThat(RefundTestApi.refunds(shown).getFirst()).containsEntry("decisionReason", MARKUP);
        assertThat(refunds.refundRows(markup).getFirst().decisionReason()).isEqualTo(MARKUP);
    }

    // IT-35-01i, m: neither a 400-day-old collection (no time limit) nor a pending account closure (C27) blocks
    @Test
    @Tag("contract")
    void aCustomerWithAPendingClosureMayStillAsk() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        String old = refunds.collected(k, moderator, d1).id();
        assertThat(api.database().update("UPDATE order_status_changes SET occurred_at = occurred_at - interval "
                + "'400 days' WHERE order_id = ?::uuid AND to_status = 'DELIVERED'", old)).isOne();
        assertThat(api.database().update("UPDATE cod_collections SET collected_at = collected_at - interval '400 days', "
                + "recorded_at = recorded_at - interval '400 days' WHERE order_id = ?::uuid", old)).isOne();
        var aged = refunds.submit(k, old, REASON);
        assertThat(aged.statusCode()).as("a collection 400 days old").isEqualTo(200);
        accountBody(aged);

        String closing = refunds.collected(k, moderator, d1).id();
        dispatch.accountState(k.userId(), "CLOSURE_REQUESTED");
        try {
            var response = refunds.submit(k, closing, REASON);
            assertThat(response.statusCode()).as("an account with a pending closure").isEqualTo(200);
            accountBody(response);
        } finally {
            dispatch.accountState(k.userId(), "ACTIVE");
        }
    }

    // IT-35-01k, IT-35-05: check order (A4)
    @Test
    @Tag("contract")
    @Tag("security")
    void theChecksRunInContractOrder() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        var l = notifications.customer(false).actor();
        String id = refunds.collected(k, moderator, d1).id();
        var before = refunds.written(id);
        String valid = PublicCartQuoteIT.encode(submitBody(REASON));
        assertError(refunds.raw(k, accountPath(id), "text/plain", valid), 415, "INVALID_REQUEST");
        assertError(refunds.raw(k, accountPath(id), JSON, "{"), 400, "INVALID_REQUEST");
        assertError(refunds.submit(k, "not-a-uuid", REASON), 404, "NOT_FOUND");
        assertError(refunds.submit(k, id, with(submitBody(REASON), "extra", "x")), 400, "INVALID_REQUEST");
        assertError(refunds.submit(k, UUID.randomUUID(), REASON), 404, "NOT_FOUND");
        assertError(refunds.submit(k, "not-a-uuid", submitBody("")), 404, "NOT_FOUND");
        assertError(refunds.submit(l, id, submitBody("")), 400, "INVALID_REQUEST");
        assertError(refunds.submitGuest(null, submitBody("")), 401, "AUTHENTICATION_REQUIRED");
        assertThat(refunds.written(id)).isEqualTo(before);

        // Another owner, an unknown id and a guest Order: one 404 body apart from the request id.
        var guest = refunds.collected(null, moderator, d1);
        var guestBefore = refunds.written(guest.id());
        var notFound = List.of(refunds.submit(l, id, REASON), refunds.submit(k, UUID.randomUUID(), REASON),
                refunds.submit(k, guest.id(), REASON));
        for (var response : notFound) assertError(response, 404, "NOT_FOUND");
        assertThat(notFound.stream().map(RefundRequestIT::withoutRequestId).distinct()).as("one 404 body").hasSize(1);
        assertError(refunds.reject(moderator, UUID.randomUUID(), 1, REJECTION), 404, "NOT_FOUND");
        assertError(refunds.reject(moderator, "not-a-uuid", 1, REJECTION), 404, "NOT_FOUND");
        assertThat(List.of(refunds.written(id), refunds.written(guest.id()))).isEqualTo(List.of(before, guestBefore));

        // An open request beats C = 0 [Q5, Q17].
        var a6 = refunds.pendingRequest(k, moderator, d1);
        refunds.voided(moderator, a6.id());
        long version = refunds.version(a6.id());
        expectCustomer(customerPayment(accountBody(refunds.submit(k, a6.id(), REASON))), null, false, "REQUESTED", null,
                REASON, null, null);
        assertThat(refunds.version(a6.id())).isEqualTo(version);

        // Review: stale beats the bound.
        var pending = refunds.pendingRequest(k, moderator, d1);
        long current = refunds.version(pending.id());
        var reviewBefore = refunds.written(pending.id());
        assertError(refunds.approve(moderator, pending.id(), current - 1, money(pending.paid().add(BigDecimal.ONE)),
                DECISION), 409, "STALE_UPDATE");
        assertThat(refunds.written(pending.id())).isEqualTo(reviewBefore);
        accountBody(refunds.submit(k, id, REASON));                                           // positive control
    }

    // IT-35-01l: the Refunds tab (C23)
    @Test
    @Tag("contract")
    void theRefundsTabListsPendingRequestsOldestRequestFirst() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        var g2 = refunds.collected(null, moderator, d1);
        var a7 = refunds.collected(k, moderator, d1);
        accountBody(refunds.submit(k, a7.id(), REASON));
        trackedBody(refunds.submitGuest(refunds.guestCookie(g2), REASON));
        var a8 = refunds.pendingRequest(k, moderator, d1);
        var a9 = refunds.pendingRequest(k, moderator, d1);
        refunds.approved(moderator, a8.id(), "0.01");
        refunds.rejected(moderator, a9.id(), REJECTION);

        int[] older = refunds.findRefund(moderator, a7.id());
        int[] newer = refunds.findRefund(moderator, g2.id());
        assertThat(older).as("A7 listed").isNotNull();
        assertThat(newer).as("G2 listed").isNotNull();
        assertThat(older[0] < newer[0] || (older[0] == newer[0] && older[1] < newer[1]))
                .as("the older request first, though its Order is newer").isTrue();
        assertThat(refunds.findRefund(moderator, a8.id())).as("approved: not pending").isNull();
        assertThat(refunds.findRefund(moderator, a9.id())).as("rejected: not pending").isNull();
        StaffOrderIT.queue(refunds.tab(moderator, 0));
        StaffOrderIT.queue(refunds.tab(admin, 0));

        // One bad value over HTTP; the other refused queries are in StaffOrderRequestsTest.
        assertError(checkout.staffQueue(moderator, "?refund=COMPLETED"), 400, "INVALID_REQUEST");
    }

    // IT-35-01n: no pending request (C13)
    @Test
    @Tag("contract")
    void aReviewWithoutAPendingRequestIsStale() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        String id = refunds.collected(k, moderator, d1).id();
        long version = refunds.version(id);
        var before = refunds.written(id);
        assertError(refunds.approve(moderator, id, version, "1.00", DECISION), 409, "STALE_UPDATE");
        assertError(refunds.reject(moderator, id, version, REJECTION), 409, "STALE_UPDATE");
        assertThat(refunds.written(id)).isEqualTo(before);

        var pending = refunds.pendingRequest(k, moderator, d1);
        refunds.approved(moderator, pending.id(), "1.00");
        long fresh = refunds.version(pending.id());
        var decided = refunds.written(pending.id());
        assertError(refunds.reject(admin, pending.id(), fresh, REJECTION), 409, "STALE_UPDATE");
        assertError(refunds.approve(admin, pending.id(), fresh, "1.00", DECISION), 409, "STALE_UPDATE");
        assertThat(refunds.written(pending.id())).isEqualTo(decided);

        // A rejected and a withdrawn request cannot be decided again either.
        var rejected = refunds.pendingRequest(k, moderator, d1);
        refunds.rejected(moderator, rejected.id(), REJECTION);
        var withdrawn = collections.deliveredOrder(PLAIN, k, moderator, d1);
        refunds.record(moderator, withdrawn.id(), collections.payable(withdrawn.id()).add(new BigDecimal("4.00")), NOTE);
        refunds.voided(moderator, withdrawn.id());
        assertThat(refunds.refundRows(withdrawn.id()).getFirst().state()).isEqualTo(RefundTestApi.WITHDRAWN);
        for (String over : List.of(rejected.id(), withdrawn.id())) {
            long current = refunds.version(over);
            var closed = refunds.written(over);
            assertError(refunds.approve(admin, over, current, "1.00", DECISION), 409, "STALE_UPDATE");
            assertError(refunds.reject(admin, over, current, REJECTION), 409, "STALE_UPDATE");
            assertThat(refunds.written(over)).as("nothing written").isEqualTo(closed);
        }
    }

    // IT-35-01j, o, IT-35-05: Staff submit on their own Order and never decide it (C32, Q13(b))
    @Test
    @Tag("contract")
    @Tag("security")
    void staffNeverDecideRefundsOnTheirOwnOrder() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        var deciders = new LinkedHashMap<CatalogTestApi.Actor, CatalogTestApi.Actor>();
        deciders.put(api.actor("MODERATOR"), moderator);
        deciders.put(api.actor("ADMIN"), admin);
        for (var pair : deciders.entrySet()) {
            var self = pair.getKey();
            var other = pair.getValue();
            var o1 = collections.deliveredOrder(PLAIN, self, other, d1);
            refunds.record(other, o1.id(), null, null);
            accountBody(refunds.submit(self, o1.id(), REASON));
            var o2 = collections.deliveredOrder(PLAIN, self, other, d1);
            BigDecimal p2 = collections.payable(o2.id());
            refunds.record(other, o2.id(), p2.add(new BigDecimal("4.00")), NOTE);
            assertThat(refunds.refundRows(o2.id())).singleElement()
                    .satisfies(row -> assertThat(row.source()).isEqualTo(EXCESS));

            for (String id : List.of(o1.id(), o2.id())) {
                var own = refunds.staffDetail(self, id);
                var theirs = refunds.staffDetail(other, id);
                assertThat(object(own.get("payment"))).containsEntry("ownOrder", true);
                assertThat(object(theirs.get("payment"))).containsEntry("ownOrder", false);
                object(own.get("payment")).put("ownOrder", false);
                assertThat(own).as("otherwise identical").isEqualTo(theirs);

                long version = refunds.version(id);
                String cap = (String) object(theirs.get("payment")).get("collected");
                var before = refunds.written(id);
                var money = refunds.collectedMoney(id);
                var wrongRole = refunds.review(k, id, approveBody(version, "0.01", DECISION));
                assertError(wrongRole, 403, "ACCESS_DENIED");
                assertError(refunds.review(d1.session(), id, approveBody(version, "0.01", DECISION)), 403,
                        "ACCESS_DENIED");
                for (var body : List.of(approveBody(version, "0.01", DECISION), approveBody(version, cap, DECISION),
                        rejectBody(version, REJECTION), approveBody(version - 1, "0.01", DECISION))) {
                    var refused = refunds.review(self, id, body);
                    assertError(refused, 403, "ACCESS_DENIED");
                    assertThat(withoutRequestId(refused)).as("the wrong-role body").isEqualTo(withoutRequestId(wrongRole));
                    assertOmits(refused, List.of(id, self.username(), o1.tracking(), o2.tracking()));
                }
                assertThat(refunds.written(id)).as("nothing written").isEqualTo(before);
                assertThat(refunds.collectedMoney(id)).isEqualTo(money);
                assertThat(refunds.findRefund(other, id)).as("still pending in the tab").isNotNull();
            }

            var approved = refunds.approved(other, o1.id(), money(collections.payable(o1.id())));
            assertThat(RefundTestApi.refunds(approved).getFirst()).containsEntry("decidedBy", other.username());
            var rejected = refunds.rejected(other, o2.id(), REJECTION);
            assertThat(RefundTestApi.refunds(rejected).getFirst()).containsEntry("decidedBy", other.username());
            assertThat(refunds.events(o1.id(), "REFUND_APPROVED")).isOne();
            assertThat(refunds.events(o2.id(), "REFUND_REJECTED")).isOne();
            assertThat(refunds.refundRows(o2.id())).as("rejecting the excess request opens no other").hasSize(1);

            var control = refunds.pendingRequest(k, other, d1);
            refunds.approved(self, control.id(), "0.01");                    // the rule is per Order, not per role
        }
    }

    /** Admin reads the same detail as the Moderator did (neither placed the Order), and reads change nothing. */
    private void assertBothStaffReadTheSame(String orderId, Map<String, Object> shown) throws Exception {
        var before = refunds.written(orderId);
        assertThat(refunds.staffDetail(moderator, orderId)).as("staff read: Moderator").isEqualTo(shown);
        assertThat(refunds.staffDetail(admin, orderId)).as("staff read: Admin").isEqualTo(shown);
        assertThat(refunds.written(orderId)).as("reads change nothing").isEqualTo(before);
    }

    private static Map<String, Object> withoutRequestId(HttpResponse<String> response) {
        var body = new LinkedHashMap<>(json(response));
        body.remove("requestId");
        return body;
    }
}
