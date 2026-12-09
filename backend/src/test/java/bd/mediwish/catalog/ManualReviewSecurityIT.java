package bd.mediwish.catalog;

import bd.mediwish.testsupport.ApiAssertions;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.io.ByteArrayOutputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static bd.mediwish.catalog.CheckoutApi.STAFF_ORDERS;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.ManualReviewTestApi.REVIEW_QUEUE;
import static bd.mediwish.catalog.ManualReviewTestApi.rejectBody;
import static bd.mediwish.catalog.StaffOrderIT.queue;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 37 IT-37-05 (C7, C13, C16, C18; AC3, AC6), cross-story 03-37 and 08-37: the full denied-path matrix of the
 * approve, reject and Review-queue routes (anonymous, signed out, Customer, Delivery Person, a guest cookie, a demoted
 * Moderator), the accepted staff actors, unknown and malformed ids and paths, the D10 reason bounds and D11 exact
 * bodies, field authorization, the post-authorization body limit, the media type and other methods; no customer or
 * guest projection carries review data; logs hold no reason or Order data. Every refusal is paired with an accepted
 * command (positive control) and leaves the Order's rows unchanged.
 */
@Tag("integration")
@Tag("security")
@ExtendWith(OutputCaptureExtension.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class ManualReviewSecurityIT {
    private static final Set<String> FORBIDDEN_REVIEW_KEYS = Set.of("review", "reviews", "reason", "actor");

    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private AccountCartApi carts;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        review = new ManualReviewTestApi(checkout);
        carts = new AccountCartApi(api);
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

    // IT-37-05: C7 denied actors, with the accepted staff actors as positive control
    @Test
    void onlyModeratorAndAdminReviewAndEveryOtherCallerIsRefusedWithoutAWrite() throws Exception {
        var guest = review.flagged(null);
        String id = guest.id();
        var before = review.written(id);

        assertDenied(null, id, 401, "AUTHENTICATION_REQUIRED");
        var signedOut = api.actor("MODERATOR");
        queue(checkout.staffQueue(signedOut, REVIEW_QUEUE));
        assertThat(api.database().update("UPDATE user_sessions SET revoked_at = now(), revoked_reason = 'logout' "
                + "WHERE user_id = ? AND revoked_at IS NULL", signedOut.userId())).isOne();
        assertDenied(signedOut, id, 401, "AUTHENTICATION_REQUIRED");
        for (String role : List.of("CUSTOMER", "DELIVERY_PERSON")) assertDenied(api.actor(role), id, 403, "ACCESS_DENIED");

        // The guest's own access cookie never authorizes a staff route.
        var lookup = checkout.lookupGuest(guest.tracking(), guest.guestPassword());
        assertThat(lookup.statusCode()).isEqualTo(204);
        String cookie = CheckoutApi.accessCookie(lookup);
        var cookieHeaders = Map.of("Cookie", "MW_GUEST_ORDER=" + cookie, "Content-Type", "application/json");
        assertError(api.application().send("POST", STAFF_ORDERS + "/" + id + "/approve", cookieHeaders,
                "{\"version\":0}"), 401, "AUTHENTICATION_REQUIRED");
        assertError(api.application().send("POST", STAFF_ORDERS + "/" + id + "/reject", cookieHeaders,
                "{\"version\":0,\"reason\":\"Synthetic reason\"}"), 401, "AUTHENTICATION_REQUIRED");
        assertError(api.application().send("GET", STAFF_ORDERS + REVIEW_QUEUE, Map.of("Cookie",
                "MW_GUEST_ORDER=" + cookie), null), 401, "AUTHENTICATION_REQUIRED");

        // A Moderator demoted after sign-in loses the session (Ticket 08).
        var account = carts.register("MODERATOR");
        var session = carts.signIn(account);
        queue(checkout.staffQueue(session, REVIEW_QUEUE));
        var user = json(api.send("GET", "/api/admin/users/" + account.userId(), admin, null));
        assertThat(api.send("PUT", "/api/admin/users/" + account.userId() + "/roles", admin,
                Map.of("role", "CUSTOMER", "rolesVersion", user.get("rolesVersion"))).statusCode()).isEqualTo(200);
        assertDenied(session, id, 401, "AUTHENTICATION_REQUIRED");
        assertThat(review.written(id)).as("refusals write nothing").isEqualTo(before);

        // Moderator, Admin (the Super Admin is an Admin by role, so it passes the same rule).
        queue(checkout.staffQueue(moderator, REVIEW_QUEUE));
        queue(checkout.staffQueue(admin, REVIEW_QUEUE));
        assertThat(review.findInQueue(admin, REVIEW_QUEUE, id)).isNotNull();
        assertThat(review.detail(moderator, id)).containsEntry("review", "PENDING");
        assertThat(StaffOrderIT.detail(review.approve(moderator, id, 0))).containsEntry("review", "APPROVED");
        var other = review.flagged(null).id();
        assertThat(StaffOrderIT.detail(review.reject(admin, other, 0, "Synthetic reason")))
                .containsEntry("review", "REJECTED").containsEntry("status", "CANCELLED");
    }

    // IT-37-05: C16 unknown and malformed ids, path forms (V1), other methods
    @Test
    void unknownIdsAndOtherPathsOrMethodsNeverReachTheHandler() throws Exception {
        String id = review.flagged(null).id();
        String plain = review.plain(null).id();
        var before = review.written(id);
        for (String path : List.of(UUID.randomUUID().toString(), "not-a-uuid", id.toUpperCase(Locale.ROOT))) {
            var approve = review.approve(moderator, path, 0);
            assertError(approve, 404, "NOT_FOUND");
            assertOmits(approve, List.of(path));
            var reject = review.reject(moderator, path, 0, "Synthetic reason");
            assertError(reject, 404, "NOT_FOUND");
            assertOmits(reject, List.of(path, "Synthetic reason"));
        }

        String base = STAFF_ORDERS + "/" + id;
        for (String command : List.of("/approve", "/reject")) {
            String body = command.equals("/approve") ? "{\"version\":0}" : "{\"version\":0,\"reason\":\"Synthetic\"}";
            assertThat(raw("POST", base + command + "/", moderator, body).statusCode()).as(command + "/").isEqualTo(403);
            assertThat(raw("GET", base + command, moderator, null).statusCode()).as("GET " + command).isEqualTo(401);
            assertThat(raw("PUT", base + command, moderator, body).statusCode()).as("PUT " + command).isEqualTo(403);
            assertThat(raw("DELETE", base + command, moderator, body).statusCode()).as("DELETE " + command)
                    .isEqualTo(403);
            for (String path : List.of(STAFF_ORDERS + "/" + id.substring(0, 8) + "%2F" + id.substring(9) + command,
                    base + "%2F" + command.substring(1), base + "/../" + id + command, base + command + "%00",
                    base + command + "%2F")) {
                assertThat(raw("POST", path, moderator, body).statusCode()).as("path form").isEqualTo(400);
            }
        }
        assertThat(review.written(id)).as("nothing reached the handler").isEqualTo(before);
        assertThat(review.reviewRows(plain)).isEmpty();
        assertThat(StaffOrderIT.detail(review.approve(moderator, id, 0))).as("positive control")
                .containsEntry("review", "APPROVED");
    }

    // IT-37-05: C13 D10 reason bounds, with the accepted edges stored whole
    @Test
    void reasonsOutsideTheBoundsAreRefusedAndTheEdgesAreStoredWhole() throws Exception {
        String id = review.flagged(null).id();
        var before = review.written(id);
        var bodies = new ArrayList<Object>();
        bodies.add(Map.of("version", 0));
        bodies.add(rejectBody(0, null));
        bodies.add(Map.of("version", 0, "reason", 5));
        bodies.add(Map.of("version", 0, "reason", List.of("Synthetic")));
        for (String reason : List.of("", "   ", " \n\t ", "  " + "x".repeat(501) + "  ", "a".repeat(499) + "\uD83D\uDE00",
                "bad\u0007reason", "tab\treason", "carriage\rreturn", "nul\u0000reason", "delete\u007Freason",
                "c1\u0085reason")) {
            bodies.add(rejectBody(0, reason));
        }
        bodies.add("{\"version\":0,\"reason\":\"a\\uD83Db\"}");          // raw JSON: an escaped lone surrogate
        for (Object body : bodies) {
            var answer = review.reject(moderator, id, body);
            assertError(answer, 400, "INVALID_REQUEST");
            assertOmits(answer, List.of("x".repeat(64), "bad\u0007reason", "tab\treason"));
        }
        byte[] invalid = concat("{\"version\":0,\"reason\":\"Synthetic ".getBytes(StandardCharsets.US_ASCII),
                new byte[]{(byte) 0xC3, (byte) 0x28}, "\"}".getBytes(StandardCharsets.US_ASCII));
        var undecodable = rawBytes("POST", STAFF_ORDERS + "/" + id + "/reject", moderator, invalid);
        assertThat(undecodable.statusCode()).as("invalid UTF-8").isEqualTo(400);
        assertThat(review.written(id)).as("refused reasons write nothing").isEqualTo(before);

        String bangla = "\u0995";                                          // one UTF-16 unit, after strip
        String fiveHundred = "y".repeat(500);
        String emoji = "z".repeat(498) + "\uD83D\uDE00";                 // 500 UTF-16 units
        String spaces = "\u00A0Synthetic\nreason\u202F";                 // not stripped: kept and counted
        var accepted = new LinkedHashMap<String, String>();
        accepted.put("  " + bangla + "  ", bangla);
        accepted.put(fiveHundred, fiveHundred);
        accepted.put("\n" + emoji, emoji);
        accepted.put(spaces, spaces);
        for (var reason : accepted.entrySet()) {
            String order = review.flagged(null).id();
            var answer = StaffOrderIT.detail(review.reject(moderator, order, 0, reason.getKey()));
            assertThat(answer).containsEntry("status", "CANCELLED");
            assertThat(ManualReviewTestApi.latestReview(answer).get("reason")).isEqualTo(reason.getValue());
            assertThat(review.reviewRows(order)).singleElement()
                    .satisfies(row -> assertThat(row.reason()).isEqualTo(reason.getValue()));
        }
    }

    // IT-37-05: D11 exact bodies, field authorization, the body limit, the media type
    @Test
    void bodiesAreExactAndBoundedAndTheActorIsAlwaysThePrincipal() throws Exception {
        String id = review.flagged(null).id();
        var before = review.written(id);
        var approveBodies = new ArrayList<Object>(List.of(Map.of(), Map.of("version", -1), Map.of("version", "0"),
                Map.of("version", 1.5), Map.of("version", 0, "note", "Synthetic note"), Map.of("version", 0, "extra", 1),
                "{}", "[]", "null", "not json", "{\"version\":"));
        for (String key : List.of("actor", "occurredAt", "status", "review", "decision", "lines", "contentsRevision")) {
            approveBodies.add(Map.of("version", 0, key, "APPROVED"));
        }
        for (Object body : approveBodies) assertError(review.approve(moderator, id, body), 400, "INVALID_REQUEST");
        for (String key : List.of("actor", "occurredAt", "status", "review", "decision", "note")) {
            var body = rejectBody(0, "Synthetic reason");
            body.put(key, key.equals("actor") ? moderator.userId().toString() : "APPROVED");
            assertError(review.reject(moderator, id, body), 400, "INVALID_REQUEST");
        }
        for (Object version : new Object[]{-1, "0", null}) {
            var body = new LinkedHashMap<String, Object>();
            body.put("version", version);
            body.put("reason", "Synthetic reason");
            assertError(review.reject(moderator, id, body), 400, "INVALID_REQUEST");
        }

        String pad = "x".repeat(17_000);
        for (String command : List.of("approve", "reject")) {
            String path = STAFF_ORDERS + "/" + id + "/" + command;
            String oversized = "{\"version\":0,\"reason\":\"Synthetic\",\"pad\":\"" + pad + "\"}";
            assertError(api.send("POST", path, moderator, oversized), 400, "INVALID_REQUEST");
            assertError(api.send("POST", path, (CatalogTestApi.Actor) null, oversized), 401, "AUTHENTICATION_REQUIRED");
            assertError(api.application().send("POST", path, Map.of("Authorization", "Bearer " + moderator.token(),
                    "Content-Type", "text/plain"), "{\"version\":0}"), 415, "INVALID_REQUEST");
        }
        assertThat(review.written(id)).as("refused bodies write nothing").isEqualTo(before);

        var approved = StaffOrderIT.detail(review.approve(admin, id, 0));
        assertThat(ManualReviewTestApi.latestReview(approved)).containsEntry("actor", admin.username())
                .containsEntry("reason", null);
        assertThat(review.reviewRows(id)).singleElement().satisfies(row -> {
            assertThat(row.actor()).isEqualTo(admin.username());
            assertThat(row.decision()).isEqualTo("APPROVED");
        });
    }

    // IT-37-05: C18 projections and log hygiene
    @Test
    void projectionsAndLogsCarryNoReasonOrPrivateData(CapturedOutput output) throws Exception {
        var customer = notifications.customer(true);
        var account = review.flagged(customer.actor());
        var guest = review.mixed(null);
        notifications.drain();                                  // the placement notices first
        String reason = "Synthetic reason " + PublicCatalogIT.token() + " needs a prescription";

        var staff = review.detail(moderator, guest.id());
        var secrets = new ArrayList<String>(List.of(guest.tracking(), account.tracking(), reason, customer.email(),
                customer.mobile(), customer.password()));
        object(staff.get("delivery")).values().forEach(value -> secrets.add((String) value));
        secrets.addAll(NotificationTestApi.secretForms(guest.guestPassword()));
        var verifier = api.database().query("SELECT guest_password_verifier, guest_binding_hash FROM orders "
                + "WHERE id = ?::uuid", row -> List.of(row.getString(1), row.getString(2)), guest.id()).getFirst();

        var rejected = review.reject(admin, guest.id(), 0, "  " + reason + "  ");
        assertThat(StaffOrderIT.detail(rejected)).containsEntry("status", "CANCELLED");
        assertOmits(rejected, verifier);
        assertOmits(rejected, NotificationTestApi.secretForms(guest.guestPassword()));
        assertOmits(rejected, List.of(customer.email(), customer.password()));
        assertThat(StaffOrderIT.detail(review.reject(moderator, account.id(), 0, reason)))
                .containsEntry("status", "CANCELLED");
        assertError(review.approve(moderator, account.id(), 1), 409, "STALE_UPDATE");
        assertError(review.reject(moderator, guest.id(), 0, reason), 409, "STALE_UPDATE");
        assertError(review.reject(moderator, guest.id(), 0, ""), 400, "INVALID_REQUEST");
        var approvedOrder = review.flagged(null);
        secrets.add(approvedOrder.tracking());
        StaffOrderIT.detail(review.approve(moderator, approvedOrder.id(), 0));

        for (var order : List.of(account, guest)) {
            var view = review.customerView(order);
            assertThat(view.statusCode()).isEqualTo(200);
            var body = json(view);
            assertThat(body).containsEntry("status", "CANCELLED");
            assertThat(keys(body)).as("customer and guest keys").doesNotContainAnyElementsOf(FORBIDDEN_REVIEW_KEYS);
            assertOmits(view, List.of(reason, "not approved", admin.username(), moderator.username()));
        }
        var lookup = checkout.lookupGuest(guest.tracking(), guest.guestPassword());
        secrets.add(CheckoutApi.accessCookie(lookup));
        notifications.drain();                                  // the rejection notices are processed too

        assertThat(output.getAll()).contains("\"message\":\"HTTP response status=");
        ApiAssertions.assertOmits("captured output", output.getAll(), secrets);
    }

    private void assertDenied(CatalogTestApi.Actor actor, String id, int status, String code) throws Exception {
        assertError(review.approve(actor, id, 0), status, code);
        assertError(review.reject(actor, id, 0, "Synthetic reason"), status, code);
        assertError(checkout.staffQueue(actor, REVIEW_QUEUE), status, code);
    }

    /** Every key at every level of a JSON body. */
    private static Set<String> keys(Object value) {
        var found = new HashSet<String>();
        if (value instanceof Map<?, ?> map) {
            map.forEach((key, nested) -> {
                found.add((String) key);
                found.addAll(keys(nested));
            });
        } else if (value instanceof List<?> list) list.forEach(nested -> found.addAll(keys(nested)));
        return found;
    }

    /** A request sent byte for byte: the path is not normalized and no header contract is asserted. */
    private HttpResponse<String> raw(String method, String path, CatalogTestApi.Actor actor, String body)
            throws Exception {
        return rawBytes(method, path, actor, body == null ? null : body.getBytes(StandardCharsets.UTF_8));
    }

    private HttpResponse<String> rawBytes(String method, String path, CatalogTestApi.Actor actor, byte[] body)
            throws Exception {
        String origin = api.application().uri("/").toString();
        var uri = URI.create(origin.substring(0, origin.length() - 1) + path);
        try (var client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build()) {
            var request = HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(10)).method(method,
                    body == null ? HttpRequest.BodyPublishers.noBody() : HttpRequest.BodyPublishers.ofByteArray(body));
            if (actor != null) request.header("Authorization", "Bearer " + actor.token());
            if (body != null) request.header("Content-Type", "application/json");
            return client.send(request.build(), HttpResponse.BodyHandlers.ofString());
        }
    }

    private static byte[] concat(byte[]... parts) {
        var out = new ByteArrayOutputStream();
        for (byte[] part : parts) out.writeBytes(part);
        return out.toByteArray();
    }
}
