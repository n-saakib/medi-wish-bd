package bd.mediwish.catalog;

import bd.mediwish.testsupport.ApiAssertions;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.math.BigDecimal;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static bd.mediwish.catalog.CheckoutApi.trackingHeaders;
import static bd.mediwish.catalog.CodCollectionTestApi.NOTE;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.catalog.PublicCartQuoteIT.encode;
import static bd.mediwish.catalog.RefundTestApi.DECISION;
import static bd.mediwish.catalog.RefundTestApi.GUEST_REFUND;
import static bd.mediwish.catalog.RefundTestApi.LOG_EXCESS;
import static bd.mediwish.catalog.RefundTestApi.LOG_TOTAL;
import static bd.mediwish.catalog.RefundTestApi.REASON;
import static bd.mediwish.catalog.RefundTestApi.REJECTION;
import static bd.mediwish.catalog.RefundTestApi.accountBody;
import static bd.mediwish.catalog.RefundTestApi.accountPath;
import static bd.mediwish.catalog.RefundTestApi.approveBody;
import static bd.mediwish.catalog.RefundTestApi.customerPayment;
import static bd.mediwish.catalog.RefundTestApi.logSecret;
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
 * Ticket 35 IT-35-05 (AC1, AC3, AC6; implementation plan A4, A8, A10, C26, C32): the single owner of the refund
 * denied-path matrix on real PostgreSQL for the account and guest submit, the review and the Refunds tab. Anonymous,
 * signed-out and demoted callers get {@code 401}; another owner's or an unknown Order {@code 404} with identical bodies;
 * revoked guest access {@code 401} and a missing CSRF pair {@code 403}; Customers and DeliveryPeople {@code 403} on the
 * staff routes; a self-review {@code 403} with the wrong-role body (Q13(b)); every body deviation {@code 400} without
 * echoing input; the body limit, media type and path forms as Tickets 40 to 42; markup stored and returned literally;
 * the customer projections carry no id, actor or source; the logs hold no reason, Tracking Number, amount, contact or
 * token. Every refusal writes nothing and is paired with an accepted command. Written test-first: red until the feature
 * exists.
 */
@Tag("integration")
@Tag("security")
@DisplayName("IT-35-05 refund security (@cross-03-35, @cross-08-35, @cross-45-35)")
@ExtendWith(OutputCaptureExtension.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class RefundSecurityIT {
    private static final String MARKUP = "<img src=x onerror=alert(1)> & \"quoted\"";
    private static final String JSON = "application/json";
    private static final String PAD = "x".repeat(17_000);

    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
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
        if (api != null) api.close();
    }

    @BeforeEach
    void resetProviders() { ControlledNotificationProviders.reset(); }

    @AfterEach
    void drain() throws Exception { notifications.drain(); }

    // IT-35-05: 401, 403 and 404 on every route
    @Test
    void routeLevelRefusalsWriteNothing() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        var l = notifications.customer(false).actor();
        var collected = refunds.collected(k, moderator, d1);
        var pending = refunds.pendingRequest(k, moderator, d1);
        var guest = refunds.collected(null, moderator, d1);
        var before = List.of(refunds.written(collected.id()), refunds.written(pending.id()), refunds.written(guest.id()));

        assertError(refunds.submit(null, collected.id(), REASON), 401, "AUTHENTICATION_REQUIRED");
        assertStaffRoutes(null, pending.id(), 401, "AUTHENTICATION_REQUIRED");
        var signedOut = dispatch.person("MODERATOR");
        assertThat(api.database().update("UPDATE user_sessions SET revoked_at = now(), revoked_reason = 'logout' "
                + "WHERE user_id = ? AND revoked_at IS NULL", signedOut.id())).isPositive();
        assertStaffRoutes(signedOut.session(), pending.id(), 401, "AUTHENTICATION_REQUIRED");
        var demoted = dispatch.person("MODERATOR");
        dispatch.changeRole(admin, demoted.id(), "CUSTOMER");
        assertStaffRoutes(demoted.session(), pending.id(), 401, "AUTHENTICATION_REQUIRED");

        // Another owner, an unknown id and a guest Order: one 404 body apart from the request id.
        var notFound = List.of(refunds.submit(l, collected.id(), REASON), refunds.submit(k, UUID.randomUUID(), REASON),
                refunds.submit(k, guest.id(), REASON));
        for (var response : notFound) assertError(response, 404, "NOT_FOUND");
        assertThat(notFound.stream().map(RefundSecurityIT::withoutRequestId).distinct()).as("one 404 body").hasSize(1);

        // Guest access: no cookie, an ended cookie, a cookie after regeneration (401); no CSRF pair (403).
        assertError(refunds.submitGuest(null, REASON), 401, "AUTHENTICATION_REQUIRED");
        // Ticket 30 D13: ending access clears the browser's cookie (the token is not revoked server-side), so the
        // browser's next submit carries no cookie.
        var ended = checkout.endTracking(refunds.guestCookie(guest));
        assertThat(ended.statusCode()).isEqualTo(204);
        assertThat(ended.headers().allValues("Set-Cookie")).singleElement().asString()
                .startsWith("MW_GUEST_ORDER=;").contains("Max-Age=0");
        assertError(refunds.submitGuest(null, REASON), 401, "AUTHENTICATION_REQUIRED");
        String rotated = refunds.guestCookie(guest);
        assertThat(api.database().update("UPDATE orders SET guest_credential_version = guest_credential_version + 1 "
                + "WHERE id = ?::uuid", guest.id())).isOne();
        assertError(refunds.submitGuest(rotated, REASON), 401, "AUTHENTICATION_REQUIRED");
        assertThat(api.database().update("UPDATE orders SET guest_credential_version = guest_credential_version - 1 "
                + "WHERE id = ?::uuid", guest.id())).isOne();
        String current = refunds.guestCookie(guest);
        assertError(api.application().send("POST", GUEST_REFUND, trackingHeaders(null, current, true),
                encode(submitBody(REASON))), 403, "ACCESS_DENIED");

        // Customers and DeliveryPeople (the assignee included) on the staff routes.
        for (var actor : List.of(k, l, d1.session(), dispatch.deliveryPerson().session())) {
            assertStaffRoutes(actor, pending.id(), 403, "ACCESS_DENIED");
        }

        assertThat(List.of(refunds.written(collected.id()), refunds.written(pending.id()), refunds.written(guest.id())))
                .as("refusals write nothing").isEqualTo(before);
        accountBody(refunds.submit(k, collected.id(), REASON));                              // positive controls
        trackedBody(refunds.submitGuest(current, REASON));
        StaffOrderIT.queue(refunds.tab(moderator, 0));
        StaffOrderIT.queue(refunds.tab(admin, 0));
        refunds.approved(admin, pending.id(), "0.01");
    }

    // IT-35-05: self-review (C32, Q13(b))
    @Test
    void aSelfReviewIsRefusedWithTheWrongRoleBody() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        for (var self : List.of(api.actor("MODERATOR"), api.actor("ADMIN"))) {
            var other = "ADMIN".equals(self.role()) ? admin : moderator;
            var customerRequest = collections.deliveredOrder(PLAIN, self, other, d1);
            refunds.record(other, customerRequest.id(), null, null);
            accountBody(refunds.submit(self, customerRequest.id(), REASON));
            var excessRequest = collections.deliveredOrder(PLAIN, self, other, d1);
            refunds.record(other, excessRequest.id(), collections.payable(excessRequest.id()).add(BigDecimal.ONE), NOTE);
            for (String id : List.of(customerRequest.id(), excessRequest.id())) {
                long version = refunds.version(id);
                var before = refunds.written(id);
                var wrongRole = refunds.review(k, id, rejectBody(version, REJECTION));
                assertError(wrongRole, 403, "ACCESS_DENIED");
                for (var body : List.of(approveBody(version, "0.01", DECISION), rejectBody(version, REJECTION),
                        rejectBody(version - 1, REJECTION))) {
                    var refused = refunds.review(self, id, body);
                    assertError(refused, 403, "ACCESS_DENIED");
                    assertThat(withoutRequestId(refused)).isEqualTo(withoutRequestId(wrongRole));
                    assertOmits(refused, List.of(id, self.username(), customerRequest.tracking(),
                            excessRequest.tracking()));
                }
                assertThat(refunds.written(id)).as("nothing written").isEqualTo(before);
                refunds.rejected(other, id, REJECTION);                                     // positive control
            }
        }
    }

    // IT-35-05: the customer body (A2)
    @Test
    void theCustomerBodyIsExactlyAReason() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        String id = refunds.collected(k, moderator, d1).id();
        var before = refunds.written(id);
        var valid = submitBody(REASON);
        for (var extra : List.of(with(valid, "amount", "1.00"), with(valid, "state", "APPROVED"),
                with(valid, "source", "COLLECTION_EXCESS"), with(valid, "version", 1), with(valid, "orderId", id))) {
            var refused = refunds.submit(k, id, extra);
            assertError(refused, 400, "INVALID_REQUEST");
            assertOmits(refused, List.of(REASON, "COLLECTION_EXCESS"));
        }
        for (String body : List.of("[]", "\"" + REASON + "\"", "null", "7")) {
            assertError(refunds.raw(k, accountPath(id), JSON, body), 400, "INVALID_REQUEST");
        }
        assertThat(refunds.written(id)).isEqualTo(before);
        accountBody(refunds.submit(k, id, MARKUP));
        assertThat(refunds.refundRows(id).getFirst().customerReason()).as("stored literally").isEqualTo(MARKUP);
        assertThat(RefundTestApi.refunds(refunds.staffDetail(moderator, id)).getFirst())
                .containsEntry("customerReason", MARKUP);
        assertThat(object(customerPayment(refunds.account(k, id)).get("refund"))).containsEntry("reason", MARKUP);
    }

    // IT-35-05: the review body (A3), shape-level then bound-level
    @Test
    void theReviewBodyIsExactAndEveryFieldIsChecked() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        String id = refunds.pendingRequest(k, moderator, d1).id();
        long version = refunds.version(id);
        var before = refunds.written(id);
        var approve = approveBody(version, "1.00", DECISION);
        var reject = rejectBody(version, REJECTION);
        var bodies = new ArrayList<Map<String, Object>>(List.of(without(approve, "version"),
                with(approve, "version", -1), with(approve, "version", "1"), without(approve, "outcome"),
                with(approve, "outcome", "approve"), with(approve, "outcome", "CANCEL"), without(approve, "amount"),
                with(reject, "amount", "1.00"), with(approve, "extra", "x"), with(approve, "reason", "a\u0007b")));
        for (Object amount : new Object[]{"-1", "0.001", "1.234", "0316", " 1", "1e3", 1, "100000000000.00",
                "0", "0.00"}) {
            bodies.add(with(approve, "amount", amount));
        }
        var allBodies = new ArrayList<Object>(bodies);
        // A lone surrogate survives only as a JSON escape; a Java string would reach the server as "a?b".
        allBodies.add("{\"version\":" + version
                + ",\"outcome\":\"APPROVE\",\"amount\":\"1.00\",\"reason\":\"a\\uD800b\"}");
        for (var body : allBodies) {
            var refused = refunds.review(moderator, id, body);
            assertError(refused, 400, "INVALID_REQUEST");
            assertOmits(refused, List.of(DECISION, REJECTION));
        }
        assertThat(refunds.written(id)).isEqualTo(before);
        var shown = refunds.staffDetail(refunds.review(moderator, id, with(reject, "reason", MARKUP)));
        assertThat(RefundTestApi.refunds(shown).getFirst()).containsEntry("decisionReason", MARKUP);
        assertThat(refunds.refundRows(id).getFirst().decisionReason()).isEqualTo(MARKUP);
    }

    // IT-35-05: size limit, media type, unknown ids and path forms (as Tickets 40 to 42)
    @Test
    void limitMediaTypeIdsAndPathFormsAreBounded() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        String collected = refunds.collected(k, moderator, d1).id();
        var guest = refunds.collected(null, moderator, d1);
        String pending = refunds.pendingRequest(k, moderator, d1).id();
        var before = List.of(refunds.written(collected), refunds.written(guest.id()), refunds.written(pending));
        String oversized = encode(submitBody(PAD));
        String oversizedReview = encode(rejectBody(refunds.version(pending), PAD));

        assertError(refunds.raw(null, accountPath(collected), JSON, oversized), 400, "INVALID_REQUEST");
        assertError(api.application().send("POST", GUEST_REFUND, trackingHeaders(checkout.csrf(), null, true),
                oversized), 400, "INVALID_REQUEST");
        assertError(refunds.raw(moderator, reviewPath(pending), JSON, oversizedReview), 400, "INVALID_REQUEST");
        assertError(refunds.raw(null, reviewPath(pending), JSON, oversizedReview), 401, "AUTHENTICATION_REQUIRED");
        assertError(refunds.raw(k, accountPath(collected), "text/plain", encode(submitBody(REASON))), 415,
                "INVALID_REQUEST");
        var plain = trackingHeaders(checkout.csrf(), refunds.guestCookie(guest), false);
        plain.put("Content-Type", "text/plain");
        assertError(api.application().send("POST", GUEST_REFUND, plain, encode(submitBody(REASON))), 415,
                "INVALID_REQUEST");
        assertError(refunds.raw(moderator, reviewPath(pending), "text/plain", "{\"version\":1}"), 415,
                "INVALID_REQUEST");
        assertError(refunds.reject(moderator, UUID.randomUUID(), 1, REJECTION), 404, "NOT_FOUND");
        assertError(refunds.reject(moderator, "not-a-uuid", 1, REJECTION), 404, "NOT_FOUND");

        for (var path : List.of(new String[]{accountPath(collected), k.token()},
                new String[]{reviewPath(pending), moderator.token()})) {
            assertThat(rawPath(path[0] + "/", path[1]).statusCode()).as(path[0] + "/").isEqualTo(403);
            int slash = path[0].lastIndexOf('/');
            String base = path[0].substring(0, slash);
            String command = path[0].substring(slash);
            for (String form : List.of(base + "%2F" + command.substring(1),
                    base + "/../" + base.substring(base.lastIndexOf('/') + 1) + command, path[0] + "%00",
                    path[0] + "%2F")) {
                assertThat(rawPath(form, path[1]).statusCode()).as("path form " + form).isEqualTo(400);
            }
        }
        assertThat(List.of(refunds.written(collected), refunds.written(guest.id()), refunds.written(pending)))
                .as("nothing stored").isEqualTo(before);
        accountBody(refunds.submit(k, collected, REASON));                                  // positive controls
        refunds.rejected(moderator, pending, REJECTION);
    }

    // IT-35-05: projections
    @Test
    void customerProjectionsCarryNoIdActorOrSourceAndStaffNoGuestSecret() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        var account = refunds.pendingRequest(k, moderator, d1);
        refunds.approved(moderator, account.id(), "0.01");
        var guest = refunds.pendingRequest(null, moderator, d1);
        refunds.rejected(admin, guest.id(), REJECTION);
        String binding = api.database().single("SELECT guest_binding_hash FROM orders WHERE id = ?::uuid",
                String.class, guest.id());
        String verifier = api.database().single("SELECT guest_password_verifier FROM orders WHERE id = ?::uuid",
                String.class, guest.id());
        var forbidden = Set.of("username", "actor", "decidedBy", "source", "customerUserId", "guestBinding");

        var accountResponse = checkout.detail(k, account.id());
        var accountBody = accountBody(accountResponse);
        assertThat(DispatchTestApi.keys(accountBody.get("payment"))).doesNotContainAnyElementsOf(forbidden);
        assertOmits(accountResponse, List.of(moderator.username(), "COLLECTION_EXCESS", "CUSTOMER"));
        var trackedResponse = checkout.trackedOrder(guest.cookie());
        assertThat(DispatchTestApi.keys(trackedBody(trackedResponse).get("payment"))).doesNotContainAnyElementsOf(forbidden);
        assertOmits(trackedResponse, List.of(admin.username(), binding, verifier, guest.order().guestPassword()));
        assertOmits(checkout.staffDetail(moderator, guest.id()), List.of(binding, verifier,
                guest.order().guestPassword()));
    }

    // IT-35-05: logs (C26), on the section 4 log fixture
    @Test
    void logsHoldNoReasonTrackingNumberAmountContactOrToken(CapturedOutput output) throws Exception {
        var d1 = dispatch.deliveryPerson();
        var customer = notifications.customer(true);
        var k = customer.actor();
        String customerReason = "Synthetic refund reason 7731";
        String staffReason = "Synthetic decision reason 8842";
        var account = refunds.deliveredOfTotal(LOG_TOTAL, k, moderator, d1);
        BigDecimal payable = collections.payable(account.id());
        refunds.record(moderator, account.id(), null, null);
        var excess = refunds.deliveredOfTotal(LOG_TOTAL, null, moderator, d1);
        BigDecimal sent = payable.add(new BigDecimal(LOG_EXCESS));
        refunds.record(moderator, excess.id(), sent, NOTE);
        var guest = refunds.deliveredOfTotal(LOG_TOTAL, null, moderator, d1);
        refunds.record(moderator, guest.id(), null, null);
        String cookie = refunds.guestCookie(guest);
        var self = api.actor("MODERATOR");                                    // C32: a self-review on the fixture
        var own = refunds.deliveredOfTotal(LOG_TOTAL, self, moderator, d1);
        refunds.record(moderator, own.id(), null, null);
        var secrets = new ArrayList<>(List.of(customerReason, staffReason, account.tracking(), excess.tracking(),
                guest.tracking(), own.tracking(), own.id(), self.username(), self.token(), logSecret(payable),
                logSecret(sent), logSecret(new BigDecimal(LOG_EXCESS)), customer.mobile(), customer.email(), k.token(),
                moderator.token(), admin.token(), d1.session().token(), guest.guestPassword(), cookie));

        assertError(refunds.submit(k, account.id(), submitBody(customerReason + "\u0007")), 400, "INVALID_REQUEST");
        accountBody(refunds.submit(k, account.id(), customerReason));
        trackedBody(refunds.submitGuest(cookie, customerReason));
        long version = refunds.version(account.id());
        assertError(refunds.approve(d1.session(), account.id(), version, money(payable), staffReason), 403,
                "ACCESS_DENIED");
        assertError(refunds.approve(moderator, account.id(), version - 1, money(payable), staffReason), 409,
                "STALE_UPDATE");
        assertError(refunds.approve(moderator, account.id(), version, money(payable.add(BigDecimal.ONE)), staffReason),
                400, "INVALID_REQUEST");
        refunds.staffDetail(refunds.approve(moderator, account.id(), version, money(payable), staffReason));
        refunds.staffDetail(refunds.reject(admin, guest.id(), refunds.version(guest.id()), staffReason));
        refunds.staffDetail(refunds.approve(moderator, excess.id(), refunds.version(excess.id()), LOG_EXCESS,
                staffReason));
        accountBody(refunds.submit(self, own.id(), customerReason));
        var selfReview = refunds.reject(self, own.id(), refunds.version(own.id()), staffReason);
        assertError(selfReview, 403, "ACCESS_DENIED");
        assertOmits(selfReview, List.of(own.id(), own.tracking(), self.username()));
        notifications.drain();

        assertThat(output.getAll()).contains("\"message\":\"HTTP response status=");
        ApiAssertions.assertOmits("captured output", output.getAll(), secrets);
    }

    /** The review and the Refunds tab for {@code actor} answer {@code status} and {@code code}. */
    private void assertStaffRoutes(CatalogTestApi.Actor actor, String orderId, int status, String code)
            throws Exception {
        assertError(refunds.reject(actor, orderId, refunds.version(orderId), REJECTION), status, code);
        assertError(refunds.tab(actor, 0), status, code);
    }

    private static Map<String, Object> withoutRequestId(HttpResponse<String> response) {
        var body = new LinkedHashMap<>(json(response));
        body.remove("requestId");
        return body;
    }

    /** A request sent byte for byte: the path is not normalized. */
    private HttpResponse<String> rawPath(String path, String token) throws Exception {
        String origin = api.application().uri("/").toString();
        var uri = URI.create(origin.substring(0, origin.length() - 1) + path);
        try (var client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build()) {
            var request = HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(10)).POST(
                    HttpRequest.BodyPublishers.ofByteArray(encode(submitBody(REASON)).getBytes(StandardCharsets.UTF_8)));
            request.header("Authorization", "Bearer " + token);
            request.header("Content-Type", JSON);
            return client.send(request.build(), HttpResponse.BodyHandlers.ofString());
        }
    }
}
