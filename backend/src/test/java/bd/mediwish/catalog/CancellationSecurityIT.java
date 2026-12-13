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

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static bd.mediwish.catalog.CancellationTestApi.CANCELLED;
import static bd.mediwish.catalog.CancellationTestApi.CONFIRMED;
import static bd.mediwish.catalog.CancellationTestApi.CUTOFF_ROUTE;
import static bd.mediwish.catalog.CancellationTestApi.DEFAULT_CUTOFF;
import static bd.mediwish.catalog.CancellationTestApi.GUEST_CANCEL;
import static bd.mediwish.catalog.CancellationTestApi.REASON;
import static bd.mediwish.catalog.CancellationTestApi.staffBody;
import static bd.mediwish.catalog.CancellationTestApi.staffDetail;
import static bd.mediwish.catalog.CheckoutApi.ACCOUNT_ORDERS;
import static bd.mediwish.catalog.CheckoutApi.STAFF_ORDERS;
import static bd.mediwish.catalog.CheckoutApi.trackingHeaders;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.DELIVERED;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.catalog.DispatchTestApi.OUT;
import static bd.mediwish.catalog.DispatchTestApi.READY;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 38 IT-38-05 (AC4, AC5, K9, K20): the single owner of the cancellation denied-path matrix on real PostgreSQL.
 * Anonymous and signed-out callers get {@code 401} on every new route; non-Admins {@code 403} on the setting;
 * Customers and DeliveryPeople {@code 403} on the staff cancel; another owner's, an unknown and a malformed id the
 * identical {@code 404}; guest cancels need CSRF ({@code 403}) and a current grant ({@code 401}), with the body parsed
 * before the grant ({@code 400}); demotions revoke at once; exact bodies, the reason rule, the body limit, the media
 * type and path forms as Ticket 40/41; markup in a reason is literal and staff-only; customer refusals are identical
 * and name no cutoff; the logs hold no reason, actor id, recipient, contents, Tracking Number or token. Every refusal
 * writes nothing and is paired with an accepted command (positive control).
 */
@Tag("integration")
@Tag("security")
@DisplayName("IT-38-05 cancellation security (@cross-03-38, @cross-08-38, @cross-30-38, @cross-45-38)")
@ExtendWith(OutputCaptureExtension.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class CancellationSecurityIT {
    private static final String MARKUP = "<img src=x onerror=alert(1)> & \"quoted\"";

    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private CancellationTestApi cancels;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        review = new ManualReviewTestApi(checkout);
        dispatch = new DispatchTestApi(review);
        cancels = new CancellationTestApi(new DeliveryOutcomeTestApi(dispatch));
        moderator = api.actor("MODERATOR");
        admin = checkout.admin();
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    @BeforeEach
    void reset() throws Exception {
        ControlledNotificationProviders.reset();
        cancels.resetCutoff();
    }

    @AfterEach
    void drain() throws Exception { notifications.drain(); }

    // IT-38-05: 401 on every new route; 403 by role (@cross-03-38)
    @Test
    void routeLevelRefusalsWriteNothing() throws Exception {
        var k = dispatch.person("CUSTOMER");
        var d1 = dispatch.deliveryPerson();
        var order = review.plain(k.session());
        String ready = dispatch.readyOrder(PLAIN, null, moderator, d1).id();
        var before = List.of(cancels.written(order.id()), cancels.written(ready));

        var signedOut = dispatch.person("ADMIN");
        assertThat(api.database().update("UPDATE user_sessions SET revoked_at = now(), revoked_reason = 'logout' "
                + "WHERE user_id = ? AND revoked_at IS NULL", signedOut.id())).isPositive();
        for (var caller : new CatalogTestApi.Actor[]{null, signedOut.session()}) {
            assertError(cancels.cutoffRead(caller), 401, "AUTHENTICATION_REQUIRED");
            assertError(cancels.cutoffWrite(caller, Map.of("cutoff", CONFIRMED)), 401, "AUTHENTICATION_REQUIRED");
            assertError(cancels.customerCancel(caller, order.id()), 401, "AUTHENTICATION_REQUIRED");
            assertError(cancels.staffCancel(caller, ready, review.version(ready), REASON), 401,
                    "AUTHENTICATION_REQUIRED");
        }
        for (var caller : List.of(k.session(), d1.session(), moderator)) {
            assertError(cancels.cutoffRead(caller), 403, "ACCESS_DENIED");
            assertError(cancels.cutoffWrite(caller, Map.of("cutoff", CONFIRMED)), 403, "ACCESS_DENIED");
        }
        for (var caller : List.of(k.session(), d1.session(), dispatch.deliveryPerson().session())) {
            assertError(cancels.staffCancel(caller, ready, review.version(ready), REASON), 403, "ACCESS_DENIED");
        }
        assertThat(List.of(cancels.written(order.id()), cancels.written(ready))).isEqualTo(before);
        assertThat(cancels.storedCutoff()).isEqualTo(DEFAULT_CUTOFF);
        assertThat(cancels.cutoffAudit()).isEmpty();

        cancels.cutoff(admin);                                                          // positive controls
        cancels.cancelledOrder(null, order);
        cancels.staffCancelled(moderator, ready);
    }

    // IT-38-05: identical 404s for another owner's, an unknown and a malformed id
    @Test
    void foreignUnknownAndMalformedIdsAnswerTheSame404() throws Exception {
        var k = api.actor("CUSTOMER");
        var k2 = api.actor("CUSTOMER");
        var foreign = review.plain(k2);
        var before = cancels.written(foreign.id());
        var answers = new ArrayList<HttpResponse<String>>();
        for (var caller : List.of(k, moderator)) {
            for (Object id : List.of(foreign.id(), UUID.randomUUID(), "not-a-uuid")) {
                answers.add(cancels.customerCancel(caller, id));
            }
        }
        for (var answer : answers) {
            assertError(answer, 404, "NOT_FOUND");
            assertOmits(answer, List.of(foreign.id(), foreign.tracking()));
        }
        assertThat(answers).extracting(CancellationSecurityIT::withoutRequestId)
                .containsOnly(withoutRequestId(answers.getFirst()));
        for (Object id : List.of(UUID.randomUUID(), "not-a-uuid")) {
            assertError(cancels.staffCancel(moderator, id, 1, REASON), 404, "NOT_FOUND");
        }
        assertThat(cancels.written(foreign.id())).isEqualTo(before);
        cancels.cancelledOrder(null, foreign);                                          // positive control
    }

    // IT-38-05: guest cancel needs CSRF and a current grant; body parsed first (@cross-30-38, @cross-45-38)
    @Test
    void guestCancelRefusesMissingTamperedExpiredRevokedAndBearerOnlyAccess() throws Exception {
        var g1 = review.plain(null);
        String cookie = cancels.open(g1);
        var before = cancels.written(g1.id());
        String expired = CancellationTestApi.forgedGuestToken(api.database(), g1.id(),
                Instant.now().minus(Duration.ofHours(2)));
        // Positive control for the forger: the same token issued now is accepted, so the expired refusal is the expiry.
        assertThat(CancellationTestApi.tracked(checkout.trackedOrder(CancellationTestApi.forgedGuestToken(
                api.database(), g1.id(), Instant.now())))).containsEntry("trackingNumber", g1.tracking());
        var denied = new ArrayList<String>();
        denied.add(null);
        denied.add(cookie.substring(0, cookie.length() - 2) + (cookie.endsWith("A") ? "BB" : "AA"));
        denied.add(expired);
        for (String value : denied) {
            assertError(guest(checkout.csrf(), value, null, "{}"), 401, "AUTHENTICATION_REQUIRED");
        }
        assertError(guest(checkout.csrf(), null, api.actor("CUSTOMER").token(), "{}"), 401,
                "AUTHENTICATION_REQUIRED");
        assertError(guest(null, cookie, null, "{}"), 403, "ACCESS_DENIED");
        for (String body : List.of("{\"version\":1}", "[]")) {
            assertError(guest(checkout.csrf(), null, null, body), 400, "INVALID_REQUEST");
        }
        assertThat(cancels.written(g1.id())).isEqualTo(before);

        var g2 = review.plain(null);
        var g2Before = cancels.written(g2.id());
        assertThat(CancellationTestApi.tracked(cancels.guestCancel(cookie))).containsEntry("trackingNumber",
                g1.tracking());
        assertThat(cancels.written(g2.id())).as("only G1 can be affected").isEqualTo(g2Before);

        // Ticket 45: a delivered staff regeneration revokes the cookie derived from the old password.
        var g3 = review.plain(null);
        String g3Cookie = cancels.open(g3);
        int credential = api.database().single("SELECT guest_credential_version FROM orders WHERE id = ?::uuid",
                Integer.class, g3.id());
        var regenerated = GuestPasswordRegenerationIT.result(checkout.regenerateGuestPassword(moderator, g3.id(),
                GuestPasswordRegenerationIT.command(UUID.randomUUID(), credential, List.of("ADDRESS"), "VERIFIED",
                        "Caller confirmed the address.")));
        var g3Before = cancels.written(g3.id());
        assertError(cancels.guestCancel(g3Cookie), 401, "AUTHENTICATION_REQUIRED");
        assertThat(cancels.written(g3.id())).isEqualTo(g3Before);
        cancels.cancelledOrder(null, new ManualReviewTestApi.Placed(g3.id(), g3.tracking(), regenerated.password(),
                null));                                                                 // positive control
    }

    // IT-38-05: demotions revoke at once (@cross-08-38)
    @Test
    void demotedAdminsAndModeratorsLoseTheRoutesAtOnce() throws Exception {
        // Only the super Admin may change an Admin's role (RoleChangePolicy); this schema has none until named here.
        var owner = api.actor("ADMIN");
        assertThat(api.database().update("INSERT INTO staff_bootstrap (id, super_admin_user_id, provisioned_at) "
                + "VALUES (1, ?, now())", owner.userId())).isOne();
        var a2 = dispatch.person("ADMIN");
        dispatch.changeRole(owner, a2.id(), "MODERATOR");
        assertError(cancels.cutoffWrite(a2.session(), Map.of("cutoff", CONFIRMED)), 401, "AUTHENTICATION_REQUIRED");
        var asModerator = dispatch.signIn(a2);
        assertError(cancels.cutoffRead(asModerator), 403, "ACCESS_DENIED");
        assertError(cancels.cutoffWrite(asModerator, Map.of("cutoff", CONFIRMED)), 403, "ACCESS_DENIED");
        assertThat(cancels.cutoffAudit()).isEmpty();

        var m2 = dispatch.person("MODERATOR");
        String order = review.plain(null).id();
        var before = cancels.written(order);
        dispatch.changeRole(owner, m2.id(), "CUSTOMER");
        assertError(cancels.staffCancel(m2.session(), order, review.version(order), REASON), 401,
                "AUTHENTICATION_REQUIRED");
        assertError(cancels.staffCancel(dispatch.signIn(m2), order, review.version(order), REASON), 403,
                "ACCESS_DENIED");
        assertThat(cancels.written(order)).isEqualTo(before);
        cancels.staffCancelled(admin, order);                                           // positive control
    }

    // IT-38-05: exact bodies, the reason rule, the limit, the media type, path forms
    @Test
    void bodiesAreExactReasonsFollowTheRuleAndPathsAreCanonical() throws Exception {
        var k = api.actor("CUSTOMER");
        var account = review.plain(k);
        var guest = review.plain(null);
        String staffOrder = review.plain(null).id();
        long sv = review.version(staffOrder);
        var before = List.of(cancels.written(account.id()), cancels.written(guest.id()), cancels.written(staffOrder));

        for (Object body : List.of(Map.of("version", 1), Map.of("reason", REASON), Map.of("x", true), "[]", "null",
                "not json", "{")) {
            assertError(cancels.customerCancel(k, account.id(), body), 400, "INVALID_REQUEST");
            assertError(cancels.guestCancel(cancels.open(guest), CancellationTestApi.text(body)), 400,
                    "INVALID_REQUEST");
        }
        var staffBodies = new ArrayList<Object>();
        for (Object reason : new Object[]{"", "   ", "\n", "x".repeat(501), "a\u0007b", "a\tb", "a\rb", 7, null,
                List.of("x")}) {
            staffBodies.add(staffBody(sv, reason));
        }
        staffBodies.add("{\"version\":" + sv + ",\"reason\":\"\\uD800 lone\"}");
        staffBodies.add(Map.of("version", sv));
        staffBodies.add(Map.of("reason", REASON));
        staffBodies.add(staffBody(-1, REASON));
        staffBodies.add(Map.of("version", "1", "reason", REASON));
        var extra = new LinkedHashMap<String, Object>(staffBody(sv, REASON));
        extra.put("byCustomer", true);
        staffBodies.add(extra);
        for (Object body : staffBodies) {
            assertError(cancels.staffCancel(moderator, staffOrder, body), 400, "INVALID_REQUEST");
        }

        // Oversized bodies (Ticket 40 / StaffRoleRegressionIT convention): an otherwise valid body padded with JSON
        // whitespace past 16 KiB, so the 400 can only come from the size limit (the valid body would be accepted).
        String pad = " ".repeat(17 * 1024);
        var valid = Map.of(ACCOUNT_ORDERS + "/" + account.id() + "/cancel", "{}",
                STAFF_ORDERS + "/" + staffOrder + "/cancel", CancellationTestApi.text(staffBody(sv, REASON)),
                CUTOFF_ROUTE, "{\"cutoff\":\"" + CONFIRMED + "\"}");
        String guestCookie = cancels.open(guest);
        assertError(cancels.guestCancel(guestCookie, "{}" + pad), 400, "INVALID_REQUEST");
        var guestTextHeaders = new HashMap<>(trackingHeaders(checkout.csrf(), guestCookie, true));
        guestTextHeaders.put("Content-Type", "text/plain");
        assertError(api.application().send("POST", GUEST_CANCEL, guestTextHeaders, "{}"), 415, "INVALID_REQUEST");
        var routes = Map.of(ACCOUNT_ORDERS + "/" + account.id() + "/cancel", k,
                STAFF_ORDERS + "/" + staffOrder + "/cancel", moderator, CUTOFF_ROUTE, admin);
        for (var entry : routes.entrySet()) {
            String path = entry.getKey();
            var actor = entry.getValue();
            String method = path.equals(CUTOFF_ROUTE) ? "PUT" : "POST";
            assertError(api.send(method, path, actor, valid.get(path) + pad), 400, "INVALID_REQUEST");
            assertError(api.application().send(method, path, Map.of("Authorization", "Bearer " + actor.token(),
                    "Content-Type", "text/plain"), "{}"), 415, "INVALID_REQUEST");
            if (path.equals(CUTOFF_ROUTE)) continue;
            int slash = path.lastIndexOf('/');
            String base = path.substring(0, slash);
            String command = path.substring(slash);
            assertThat(raw(path + "/", actor).statusCode()).as(path + "/").isEqualTo(403);
            for (String form : List.of(base + "%2F" + command.substring(1), base + "/../" + base.substring(
                    base.lastIndexOf('/') + 1) + command, path + "%00", path + "%2F")) {
                assertThat(raw(form, actor).statusCode()).as("path form").isEqualTo(400);
            }
        }
        assertThat(List.of(cancels.written(account.id()), cancels.written(guest.id()), cancels.written(staffOrder)))
                .as("nothing stored").isEqualTo(before);
        assertThat(cancels.cutoffAudit()).isEmpty();

        // A 500-unit reason (an astral character counts as two UTF-16 units) is accepted: positive control.
        String longest = "📦" + "r".repeat(498);
        assertThat(CancellationTestApi.lastHistory(staffDetail(cancels.staffCancel(moderator, staffOrder, sv,
                longest)))).containsEntry("note", longest);
        cancels.cancelledOrder(null, account);
        cancels.cancelledOrder(null, guest);
    }

    // IT-38-05: markup is literal and staff-only
    @Test
    void markupInAReasonIsStoredAndShownLiterallyToStaffOnly() throws Exception {
        var k = api.actor("CUSTOMER");
        var order = review.plain(k);
        staffDetail(cancels.staffCancel(moderator, order.id(), review.version(order.id()), MARKUP));
        assertThat(cancels.cancellationRow(order.id()).note()).isEqualTo(MARKUP);
        assertThat(items(review.detail(moderator, order.id()), "history")).last()
                .satisfies(entry -> assertThat(entry).containsEntry("note", MARKUP));
        assertOmits(checkout.detail(k, order.id()), List.of(MARKUP, "onerror"));
        var guest = review.plain(null);
        staffDetail(cancels.staffCancel(admin, guest.id(), review.version(guest.id()), MARKUP));
        assertOmits(checkout.trackedOrder(cancels.open(guest)), List.of(MARKUP, "onerror"));
    }

    // IT-38-05: customer refusals are identical and name no cutoff (K20)
    @Test
    void customerRefusalsAreIdenticalAndNameNoCutoff() throws Exception {
        var k = api.actor("CUSTOMER");
        var d1 = dispatch.deliveryPerson();
        var pastCutoff = dispatch.readyOrder(PLAIN, k, moderator, d1).order();
        var terminal = cancels.orderIn(DELIVERED, k, moderator, d1);
        var cancelled = review.plain(k);
        cancels.cancelledOrder(null, cancelled);
        var guestPast = dispatch.readyOrder(PLAIN, null, moderator, d1).order();
        var guestCancelled = review.plain(null);
        cancels.cancelledOrder(null, guestCancelled);

        var answers = new ArrayList<HttpResponse<String>>();
        for (var order : List.of(pastCutoff, terminal, cancelled, guestPast, guestCancelled)) {
            answers.add(cancels.selfCancel(order));
        }
        for (var answer : answers) {
            assertError(answer, 409, "STALE_UPDATE");
            assertOmits(answer, List.of(READY, OUT, CONFIRMED, "cutoff", "Cutoff"));
        }
        assertThat(answers).extracting(CancellationSecurityIT::withoutRequestId)
                .containsOnly(withoutRequestId(answers.getFirst()));
        assertThat(cancels.storedStatus(pastCutoff.id())).isEqualTo(READY);
        assertThat(cancels.storedStatus(cancelled.id())).isEqualTo(CANCELLED);
    }

    // IT-38-05: logs (D22)
    @Test
    void logsHoldNoReasonActorRecipientContentsTrackingNumberOrToken(CapturedOutput output) throws Exception {
        var customer = notifications.customer(true);
        var order = review.plain(customer.actor());
        var guest = review.plain(null);
        String cookie = cancels.open(guest);
        var staffOrder = review.plain(null);
        var staff = review.detail(moderator, order.id());
        String reason = "Synthetic log probe reason 3817";
        var secrets = new ArrayList<String>(List.of(order.tracking(), guest.tracking(), guest.guestPassword(),
                staffOrder.tracking(), customer.mobile(), customer.email(), reason, cookie, moderator.token(),
                admin.token(), customer.actor().token(),
                api.database().single("SELECT id::text FROM users WHERE username = ?", String.class,
                        admin.username())));
        object(staff.get("delivery")).values().forEach(value -> secrets.add(String.valueOf(value)));
        items(staff, "lines").forEach(line -> secrets.add((String) line.get("name")));

        assertError(cancels.staffCancel(moderator, staffOrder.id(), staffBody(review.version(staffOrder.id()),
                reason + "\u0007")), 400, "INVALID_REQUEST");
        assertError(cancels.staffCancel(moderator, staffOrder.id(), review.version(staffOrder.id()) + 1, reason),
                409, "STALE_UPDATE");
        cancels.setCutoff(admin, CONFIRMED);
        assertError(cancels.cutoffWrite(admin, Map.of("cutoff", "DELIVERED")), 400, "INVALID_REQUEST");
        cancels.restoreDefault(admin);
        cancels.cutoff(admin);
        assertError(cancels.guestCancel(null), 401, "AUTHENTICATION_REQUIRED");
        cancels.customerCancel(customer.actor(), order.id());
        assertError(cancels.customerCancel(customer.actor(), order.id()), 409, "STALE_UPDATE");
        CancellationTestApi.tracked(cancels.guestCancel(cookie));
        staffDetail(cancels.staffCancel(moderator, staffOrder.id(), review.version(staffOrder.id()), reason));
        review.detail(moderator, staffOrder.id());
        notifications.drain();

        assertThat(output.getAll()).contains("\"message\":\"HTTP response status=");
        ApiAssertions.assertOmits("captured output", output.getAll(), secrets);
    }

    /** A guest cancel with each part only when given: CSRF pair, access cookie, Bearer token; JSON body as given. */
    private HttpResponse<String> guest(String csrf, String cookie, String bearer, String body) throws Exception {
        var headers = new HashMap<>(trackingHeaders(csrf, cookie, true));
        if (bearer != null) headers.put("Authorization", "Bearer " + bearer);
        return api.application().send("POST", GUEST_CANCEL, headers, body);
    }

    private static Map<String, Object> withoutRequestId(HttpResponse<String> response) {
        var body = new HashMap<>(json(response));
        body.remove("requestId");
        return body;
    }

    /** A request sent byte for byte: the path is not normalized. */
    private HttpResponse<String> raw(String path, CatalogTestApi.Actor actor) throws Exception {
        String origin = api.application().uri("/").toString();
        var uri = URI.create(origin.substring(0, origin.length() - 1) + path);
        try (var client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build()) {
            var request = HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(10)).POST(
                    HttpRequest.BodyPublishers.ofByteArray("{}".getBytes(StandardCharsets.UTF_8)));
            request.header("Authorization", "Bearer " + actor.token());
            request.header("Content-Type", "application/json");
            return client.send(request.build(), HttpResponse.BodyHandlers.ofString());
        }
    }
}
