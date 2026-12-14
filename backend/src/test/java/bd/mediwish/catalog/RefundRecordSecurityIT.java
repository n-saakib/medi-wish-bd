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
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static bd.mediwish.catalog.CheckoutApi.trackingHeaders;
import static bd.mediwish.catalog.CodCollectionTestApi.NOTE;
import static bd.mediwish.catalog.PublicCartQuoteIT.encode;
import static bd.mediwish.catalog.RefundTestApi.LOG_EXCESS;
import static bd.mediwish.catalog.RefundTestApi.LOG_TOTAL;
import static bd.mediwish.catalog.RefundTestApi.accountBody;
import static bd.mediwish.catalog.RefundTestApi.dhakaToday;
import static bd.mediwish.catalog.RefundTestApi.figures;
import static bd.mediwish.catalog.RefundTestApi.logSecret;
import static bd.mediwish.catalog.RefundTestApi.money;
import static bd.mediwish.catalog.RefundTestApi.recordBody;
import static bd.mediwish.catalog.RefundTestApi.recordPath;
import static bd.mediwish.catalog.RefundTestApi.syntheticRefundReference;
import static bd.mediwish.catalog.RefundTestApi.trackedBody;
import static bd.mediwish.catalog.RefundTestApi.with;
import static bd.mediwish.catalog.RefundTestApi.without;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 36 IT-36-04 (AC1, AC6; implementation plan A2, A6, A8, C24, Q3, Q4) on real PostgreSQL: the denied-path matrix
 * of the record command and the Refunds to send queue, the own-Order refusal with the wrong-role body, every body
 * deviation without echoing input, the body limit, media type and path forms as Tickets 40 to 42, the record being
 * final (no other verb or void route), and the logs holding no amount, reference, note, money date, Tracking Number,
 * contact or token. Every refusal writes nothing and is paired with an accepted command. Written test-first: red until
 * the feature exists.
 */
@Tag("integration")
@Tag("security")
@DisplayName("IT-36-04 refund record security (@cross-03-36, @cross-08-36)")
@ExtendWith(OutputCaptureExtension.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class RefundRecordSecurityIT {
    private static final String JSON = "application/json";
    private static final String PAD = " ".repeat(17_000);
    private static final String SHORT_NOTE = "Synthetic short note 5521";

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

    // IT-36-04: 401 and 403 on the record command and the queue
    @Test
    void routeLevelRefusalsWriteNothing() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        var l = notifications.customer(false).actor();
        var account = refunds.approvedRequest(k, moderator, d1, LOG_TOTAL, "200.00");
        var guest = refunds.approvedRequest(null, moderator, d1, LOG_TOTAL, "200.00");
        var before = List.of(refunds.written(account.id()), refunds.written(guest.id()));

        // No Bearer, a signed-out token, a demoted Moderator's old token, a guest cookie alone: 401.
        assertRecord(null, account.id(), 401, "AUTHENTICATION_REQUIRED");
        var signedOut = dispatch.person("MODERATOR");
        assertThat(api.database().update("UPDATE user_sessions SET revoked_at = now(), revoked_reason = 'logout' "
                + "WHERE user_id = ? AND revoked_at IS NULL", signedOut.id())).isPositive();
        assertRecord(signedOut.session(), account.id(), 401, "AUTHENTICATION_REQUIRED");
        var demoted = dispatch.person("MODERATOR");
        dispatch.changeRole(admin, demoted.id(), "CUSTOMER");
        assertRecord(demoted.session(), account.id(), 401, "AUTHENTICATION_REQUIRED");
        var cookieOnly = api.application().send("POST", recordPath(guest.id()),
                trackingHeaders(checkout.csrf(), guest.cookie(), true),
                encode(validBody(guest.id())));
        assertError(cookieOnly, 401, "AUTHENTICATION_REQUIRED");

        // Customers (the owner included) and DeliveryPeople (the assignee included): 403.
        for (var actor : List.of(k, l, d1.session(), dispatch.deliveryPerson().session())) {
            assertRecord(actor, account.id(), 403, "ACCESS_DENIED");
        }
        var wrongRole = refunds.recordRefund(k, account.id(), validBody(account.id()));
        assertThat(refunds.written(account.id())).isEqualTo(before.get(0));
        assertThat(refunds.written(guest.id())).isEqualTo(before.get(1));
        assertOmits(wrongRole, List.of(account.id(), account.order().tracking()));

        // The Refunds to send queue: 401, 403 and 403.
        assertError(refunds.sendTab(null, 0), 401, "AUTHENTICATION_REQUIRED");
        assertError(refunds.sendTab(k, 0), 403, "ACCESS_DENIED");
        assertError(refunds.sendTab(d1.session(), 0), 403, "ACCESS_DENIED");

        // Positive controls.
        StaffOrderIT.queue(refunds.sendTab(moderator, 0));
        StaffOrderIT.queue(refunds.sendTab(admin, 0));
        refunds.recordedRefund(moderator, account.id(), "200.00", null);
        refunds.recordedRefund(admin, guest.id(), "200.00", null);
    }

    // IT-36-04: the own-Order refusal (Q3) with the wrong-role body
    @Test
    void recordingYourOwnOrderIsRefusedWithTheWrongRoleBody() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        for (var self : List.of(api.actor("MODERATOR"), api.actor("ADMIN"))) {
            var other = "ADMIN".equals(self.role()) ? moderator : admin;
            var pending = refunds.pendingRequest(self, other, d1, LOG_TOTAL);
            var order = pending.order();
            refunds.approve(pending, other, "200.00");
            String id = pending.id();
            var wrongRole = refunds.recordRefund(k, id, validBody(id));
            assertError(wrongRole, 403, "ACCESS_DENIED");
            var before = refunds.written(id);
            long version = refunds.version(id);
            assertThat(figures(refunds.staffDetail(self, id)).get(4)).as("ownOrder for the placer").isEqualTo(true);
            for (long sent : new long[]{version, version - 1}) {
                var refused = refunds.recordRefund(self, id, recordBody(sent, "200.00", dhakaToday().toString(),
                        syntheticRefundReference(), null));
                assertError(refused, 403, "ACCESS_DENIED");
                assertThat(withoutRequestId(refused)).isEqualTo(withoutRequestId(wrongRole));
                assertOmits(refused, List.of(id, order.tracking(), self.username()));
            }
            assertThat(refunds.written(id)).as("nothing written").isEqualTo(before);
            refunds.recordedRefund(api.actor("MODERATOR"), id, "200.00", null);          // another Moderator records
        }
    }

    // IT-36-04: the body (A2), shape-level then bound-level, without echoing input
    @Test
    void theBodyIsExactAndEveryFieldIsChecked() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        String id = refunds.approvedRequest(k, moderator, d1, LOG_TOTAL, "200.00").id();
        var before = refunds.written(id);
        long version = refunds.version(id);
        String reference = syntheticRefundReference();
        var valid = recordBody(version, "200.00", dhakaToday().toString(), reference, SHORT_NOTE);

        var bodies = new ArrayList<Map<String, Object>>(List.of(without(valid, "version"),
                with(valid, "version", -1), with(valid, "version", "1"), with(valid, "version", 1.5),
                without(valid, "amount"), without(valid, "reference"), without(valid, "refundedOn"),
                without(valid, "note"), with(valid, "state", "COMPLETED"), with(valid, "orderId", id),
                with(valid, "recordedBy", moderator.username())));
        for (Object amount : new Object[]{"1e3", 200, " 1", "100000000000.00", "-1", "0.00", "0.001", "200.01", null,
                "200,00"}) {
            bodies.add(with(valid, "amount", amount));
        }
        var allBodies = new ArrayList<Object>(bodies);
        for (String text : List.of("[]", "null", "7", "\"" + reference + "\"", "", "{", "{\"version\":}")) {
            assertError(refunds.raw(moderator, recordPath(id), JSON, text), 400, "INVALID_REQUEST");
        }
        // A lone surrogate survives only as a JSON escape.
        allBodies.add("{\"version\":" + version + ",\"amount\":\"200.00\",\"refundedOn\":\"" + dhakaToday()
                + "\",\"reference\":\"" + reference + "\",\"note\":\"a\\uD800b\"}");
        for (var body : allBodies) {
            var refused = refunds.recordRefund(moderator, id, body);
            assertError(refused, 400, "INVALID_REQUEST");
            assertOmits(refused, List.of(reference, SHORT_NOTE));
        }
        assertThat(refunds.written(id)).as("nothing written").isEqualTo(before);
        refunds.recordedRefund(moderator, id, "200.00", null);                              // positive control
    }

    // IT-36-04: size limit, media type, unknown ids and path forms (as Tickets 40 to 42)
    @Test
    void limitMediaTypeIdsAndPathFormsAreBounded() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        String id = refunds.approvedRequest(k, moderator, d1, LOG_TOTAL, "200.00").id();
        var before = refunds.written(id);
        long version = refunds.version(id);
        String today = dhakaToday().toString();
        String valid = encode(recordBody(version, "200.00", today, syntheticRefundReference(), null));
        // Valid apart from its size: only the body limit explains the refusal.
        String oversized = "{" + PAD + valid.substring(1);

        assertError(refunds.raw(moderator, recordPath(id), JSON, oversized), 400, "INVALID_REQUEST");
        assertError(refunds.raw(null, recordPath(id), JSON, oversized), 401, "AUTHENTICATION_REQUIRED");
        assertError(refunds.raw(k, recordPath(id), JSON, oversized), 403, "ACCESS_DENIED");
        assertError(refunds.raw(moderator, recordPath(id), "text/plain", valid), 415, "INVALID_REQUEST");
        var notFound = List.of(refunds.recordRefund(moderator, UUID.randomUUID(), validBody(id)),
                refunds.recordRefund(moderator, "not-a-uuid", validBody(id)));
        for (var response : notFound) assertError(response, 404, "NOT_FOUND");
        assertThat(notFound.stream().map(RefundRecordSecurityIT::withoutRequestId).distinct()).as("one 404 body")
                .hasSize(1);

        assertThat(rawPath(recordPath(id) + "/", moderator.token(), valid).statusCode()).as("trailing slash")
                .isEqualTo(403);
        String base = recordPath(id).substring(0, recordPath(id).lastIndexOf('/'));
        String command = recordPath(id).substring(recordPath(id).lastIndexOf('/') + 1);
        for (String form : List.of(base + "%2F" + command, base + "/../" + base.substring(base.lastIndexOf('/') + 1)
                + "/" + command, recordPath(id) + "%00", recordPath(id) + "%2F")) {
            assertThat(rawPath(form, moderator.token(), valid).statusCode()).as("path form " + form).isEqualTo(400);
        }
        assertThat(refunds.written(id)).as("nothing stored").isEqualTo(before);
        refunds.recordedRefund(moderator, id, "200.00", null);                              // positive control
    }

    // IT-36-04: the record is final (Q4): no other verb, no void-the-record route
    @Test
    void theRecordIsFinal() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        String id = refunds.approvedRequest(k, moderator, d1, LOG_TOTAL, "200.00").id();
        refunds.recordedRefund(moderator, id, "200.00", null);
        var before = refunds.written(id);
        long version = refunds.version(id);
        var body = recordBody(version, "100.00", dhakaToday().toString(), syntheticRefundReference(), SHORT_NOTE);
        for (String verb : List.of("PUT", "DELETE", "PATCH")) {
            assertThat(api.send(verb, recordPath(id), moderator, body).statusCode()).as(verb)
                    .isIn(401, 403, 404, 405);
        }
        for (var actor : new CatalogTestApi.Actor[]{moderator, admin}) {
            assertThat(api.send("POST", CheckoutApi.STAFF_ORDERS + "/" + id + "/refund/void", actor, body)
                    .statusCode()).isIn(401, 403, 404, 405);
            assertThat(api.send("POST", CheckoutApi.STAFF_ORDERS + "/" + id + "/refund/correct", actor, body)
                    .statusCode()).isIn(401, 403, 404, 405);
        }
        assertThat(refunds.written(id)).isEqualTo(before);
        assertThat(refunds.version(id)).isEqualTo(version);
        assertThat(refunds.refundRecords(id)).hasSize(1);
        refunds.staffDetail(moderator, id);                                                  // no correction control
    }

    // IT-36-04: projections
    @Test
    void customerProjectionsCarryNoEvidenceAndStaffNoGuestSecret() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(false).actor();
        var account = refunds.approvedRequest(k, moderator, d1, LOG_TOTAL, "200.00");
        var guest = refunds.approvedRequest(null, moderator, d1, LOG_TOTAL, "200.00");
        String reference = syntheticRefundReference();
        for (var order : List.of(account, guest)) {
            refunds.recordedRefund(moderator, order.id(), "150.00", dhakaToday(), reference, SHORT_NOTE);
        }
        String binding = api.database().single("SELECT guest_binding_hash FROM orders WHERE id = ?::uuid",
                String.class, guest.id());
        String verifier = api.database().single("SELECT guest_password_verifier FROM orders WHERE id = ?::uuid",
                String.class, guest.id());
        var accountResponse = checkout.detail(k, account.id());
        var trackedResponse = checkout.trackedOrder(guest.cookie());
        for (var response : List.of(accountResponse, trackedResponse)) {
            assertOmits(response, List.of(reference, SHORT_NOTE, moderator.username()));
            // The Ticket 36 evidence keys occur nowhere in a customer body; the full list applies to payment only.
            for (String key : List.of("reference", "note", "recordedBy", "recordedAt")) {
                assertThat(response.body()).as("no \"%s\" key", key).doesNotContain("\"" + key + "\"");
            }
        }
        assertOmits(trackedResponse, List.of(binding, verifier, guest.order().guestPassword()));
        assertOmits(checkout.staffDetail(moderator, guest.id()), List.of(binding, verifier,
                guest.order().guestPassword()));
        assertThat(trackedBody(trackedResponse)).isNotEmpty();
        assertThat(accountBody(accountResponse)).isNotEmpty();
    }

    // IT-36-04: logs (C24), at log-secret amounts, over a record, its replay and its refusals
    @Test
    void logsHoldNoAmountEvidenceDateTrackingNumberContactOrToken(CapturedOutput output) throws Exception {
        var d1 = dispatch.deliveryPerson();
        var customer = notifications.customer(true);
        var k = customer.actor();
        BigDecimal approved = new BigDecimal("386.17");
        BigDecimal recorded = new BigDecimal("271.35");
        String reference = syntheticRefundReference();
        var account = refunds.pendingRequest(k, moderator, d1, LOG_TOTAL);
        var guest = refunds.pendingRequest(null, moderator, d1, LOG_TOTAL);
        var excess = refunds.deliveredOfTotal(LOG_TOTAL, null, moderator, d1);
        BigDecimal payable = collections.payable(excess.id());
        BigDecimal sent = payable.add(new BigDecimal(LOG_EXCESS));
        refunds.record(moderator, excess.id(), sent, NOTE);
        for (String id : List.of(account.id(), guest.id())) refunds.moveCollectionBack(id, 3);
        refunds.moveCollectionBack(excess.id(), 3);
        LocalDate moneyDate = dhakaToday().minusDays(2);
        var secrets = new ArrayList<>(List.of(reference, SHORT_NOTE, moneyDate.toString(), account.order().tracking(),
                guest.order().tracking(), excess.tracking(), logSecret(approved), logSecret(recorded),
                logSecret(payable), logSecret(sent), logSecret(new BigDecimal(LOG_EXCESS)), customer.mobile(),
                customer.email(), customer.password(), k.token(), moderator.token(), admin.token(),
                d1.session().token(), guest.order().guestPassword(), guest.cookie()));

        refunds.approved(moderator, account.id(), money(approved));
        refunds.approved(moderator, guest.id(), money(approved));
        refunds.approved(moderator, excess.id(), LOG_EXCESS);
        long version = refunds.version(account.id());
        var body = recordBody(version, money(recorded), moneyDate.toString(), reference, SHORT_NOTE);
        assertError(refunds.recordRefund(d1.session(), account.id(), body), 403, "ACCESS_DENIED");
        assertError(refunds.recordRefund(moderator, account.id(), with(body, "amount", "386.18")), 400,
                "INVALID_REQUEST");
        assertError(refunds.recordRefund(moderator, account.id(), without(body, "note")), 400, "INVALID_REQUEST");
        assertError(refunds.recordRefund(moderator, account.id(), with(body, "version", version - 1)), 409,
                "STALE_UPDATE");
        assertThat(refunds.recordRefund(moderator, account.id(), body).statusCode()).isEqualTo(200);
        assertError(refunds.recordRefund(moderator, account.id(), body), 409, "STALE_UPDATE");
        refunds.recordedRefund(admin, guest.id(), money(recorded), moneyDate, reference, SHORT_NOTE);
        refunds.recordedRefund(moderator, excess.id(), LOG_EXCESS, moneyDate, reference, null);
        notifications.drain();

        assertThat(output.getAll()).contains("\"message\":\"HTTP response status=");
        ApiAssertions.assertOmits("captured output", output.getAll(), secrets);
    }

    private Map<String, Object> validBody(String orderId) throws Exception {
        return recordBody(refunds.version(orderId), "200.00", dhakaToday().toString(), syntheticRefundReference(), null);
    }

    /** The record command for {@code actor} answers {@code status} and {@code code} and writes nothing. */
    private void assertRecord(CatalogTestApi.Actor actor, String orderId, int status, String code) throws Exception {
        var before = refunds.written(orderId);
        assertError(refunds.recordRefund(actor, orderId, validBody(orderId)), status, code);
        assertThat(refunds.written(orderId)).isEqualTo(before);
    }

    private static Map<String, Object> withoutRequestId(HttpResponse<String> response) {
        var body = new LinkedHashMap<>(json(response));
        body.remove("requestId");
        return body;
    }

    /** A request sent byte for byte: the path is not normalized. */
    private HttpResponse<String> rawPath(String path, String token, String body) throws Exception {
        String origin = api.application().uri("/").toString();
        var uri = URI.create(origin.substring(0, origin.length() - 1) + path);
        try (var client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build()) {
            var request = HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(10))
                    .POST(HttpRequest.BodyPublishers.ofByteArray(body.getBytes(StandardCharsets.UTF_8)));
            request.header("Authorization", "Bearer " + token);
            request.header("Content-Type", JSON);
            return client.send(request.build(), HttpResponse.BodyHandlers.ofString());
        }
    }
}
