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
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;

import static bd.mediwish.catalog.CheckoutApi.STAFF_ORDERS;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.DispatchTestApi.DELIVERY_ORDERS;
import static bd.mediwish.catalog.DispatchTestApi.DELIVERY_PEOPLE;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.catalog.DispatchTestApi.OUT;
import static bd.mediwish.catalog.DispatchTestApi.READY;
import static bd.mediwish.catalog.DispatchTestApi.deliveryPage;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 40 IT-40-05 (K7, K12, K16, K17; AC3, AC4, AC6): the single owner of the dispatch denied-path matrix on real
 * PostgreSQL. Anonymous and signed-out callers get {@code 401}; Customers and DeliveryPeople {@code 403} on staff
 * routes and Customers on delivery routes; never-assigned Moderators and Admins an empty list and pickup {@code 404};
 * another person's Order, an unknown id and a malformed id the identical {@code 404}; exact bodies ({@code 400}),
 * the body limit, media type and path forms as Ticket 37; and the logs hold no recipient, contents, Tracking Number or
 * token. Every refusal writes nothing and is paired with an accepted command (positive control).
 */
@Tag("integration")
@Tag("security")
@DisplayName("IT-40-05 dispatch security (@cross-03-40, @cross-08-40)")
@ExtendWith(OutputCaptureExtension.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class DispatchSecurityIT {
    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        review = new ManualReviewTestApi(checkout);
        dispatch = new DispatchTestApi(review);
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

    // IT-40-05: 401, 403, guest cookie, never-assigned staff
    @Test
    void routeLevelRefusalsWriteNothing() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        var guest = dispatch.confirmed(PLAIN, null, moderator);
        String confirmed = guest.id();
        String ready = dispatch.readyOrder(PLAIN, null, moderator, d1).id();
        var before = List.of(dispatch.written(confirmed), dispatch.written(ready));

        // No Bearer, then a signed-out session.
        assertEveryRoute(null, confirmed, ready, d2, 401, "AUTHENTICATION_REQUIRED", 401, "AUTHENTICATION_REQUIRED");
        var signedOut = dispatch.deliveryPerson();
        deliveryPage(dispatch.deliveryOrders(signedOut.session(), "?status=" + READY));
        assertThat(api.database().update("UPDATE user_sessions SET revoked_at = now(), revoked_reason = 'logout' "
                + "WHERE user_id = ? AND revoked_at IS NULL", signedOut.id())).isPositive();
        assertEveryRoute(signedOut.session(), confirmed, ready, d2, 401, "AUTHENTICATION_REQUIRED", 401,
                "AUTHENTICATION_REQUIRED");

        // Customer: 403 everywhere; DeliveryPerson: 403 on the staff routes.
        var customer = dispatch.person("CUSTOMER").session();
        assertEveryRoute(customer, confirmed, ready, d2, 403, "ACCESS_DENIED", 403, "ACCESS_DENIED");
        assertStaffRoutes(d1.session(), confirmed, ready, d2, 403, "ACCESS_DENIED");
        assertError(checkout.staffQueue(d1.session(), ""), 403, "ACCESS_DENIED");
        assertError(checkout.staffDetail(d1.session(), ready), 403, "ACCESS_DENIED");

        // The guest's access cookie alone authorizes no route here.
        var lookup = checkout.lookupGuest(guest.tracking(), guest.guestPassword());
        assertThat(lookup.statusCode()).isEqualTo(204);
        var cookie = Map.of("Cookie", "MW_GUEST_ORDER=" + CheckoutApi.accessCookie(lookup),
                "Content-Type", "application/json");
        assertError(api.application().send("GET", DELIVERY_ORDERS + "?status=" + READY, cookie, null), 401,
                "AUTHENTICATION_REQUIRED");
        assertError(api.application().send("POST", DELIVERY_ORDERS + "/" + confirmed + "/pickup", cookie,
                "{\"version\":1}"), 401, "AUTHENTICATION_REQUIRED");
        assertThat(List.of(dispatch.written(confirmed), dispatch.written(ready))).as("refusals write nothing")
                .isEqualTo(before);

        // Never-assigned Moderator and Admin: empty lists, pickup 404 (TEST-32, OD1).
        for (var staff : List.of(moderator, admin)) {
            for (String status : List.of(READY, OUT)) {
                assertThat(items(deliveryPage(dispatch.deliveryOrders(staff, "?status=" + status)), "items")).isEmpty();
            }
            assertError(dispatch.pickup(staff, ready, review.version(ready)), 404, "NOT_FOUND");
        }
        assertThat(dispatch.written(ready)).isEqualTo(before.getLast());

        // Positive controls: staff ready, the assignee picks up.
        assertThat(StaffOrderIT.detail(dispatch.ready(admin, confirmed, review.version(confirmed), d2.id())))
                .containsEntry("status", READY);
        dispatch.pickedUp(d1, ready);
    }

    // IT-40-05: identical 404s
    @Test
    void outsideVisibilityUnknownAndMalformedIdsAnswerTheSame404() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        String ready = dispatch.readyOrder(PLAIN, null, moderator, d1).id();
        String confirmed = dispatch.confirmed(PLAIN, null, moderator).id();
        long version = review.version(ready);
        long cv = review.version(confirmed);
        var before = dispatch.written(ready);
        var confirmedBefore = dispatch.written(confirmed);

        // The legitimate actor with the upper-cased real id: not canonical, so 404.
        assertError(dispatch.pickup(d1.session(), ready.toUpperCase(Locale.ROOT), version), 404, "NOT_FOUND");

        var pickups = new ArrayList<HttpResponse<String>>();
        for (String path : List.of(ready, UUID.randomUUID().toString(), "not-a-uuid",
                ready.toUpperCase(Locale.ROOT))) {
            var answer = dispatch.pickup(d2.session(), path, version);
            assertError(answer, 404, "NOT_FOUND");
            assertOmits(answer, List.of(ready));
            pickups.add(answer);
        }
        assertThat(pickups).extracting(DispatchSecurityIT::withoutRequestId).containsOnly(withoutRequestId(
                pickups.getFirst()));

        var detail404 = checkout.staffDetail(moderator, UUID.randomUUID());
        assertError(detail404, 404, "NOT_FOUND");
        for (String path : List.of(UUID.randomUUID().toString(), "not-a-uuid")) {
            for (var answer : List.of(dispatch.ready(moderator, path, 1, d1.id()),
                    dispatch.assignment(moderator, path, 1, d2.id()))) {
                assertError(answer, 404, "NOT_FOUND");
                assertThat(withoutRequestId(answer)).as("as the Ticket 34 detail 404")
                        .isEqualTo(withoutRequestId(detail404));
            }
        }
        for (var answer : List.of(dispatch.ready(moderator, confirmed.toUpperCase(Locale.ROOT), cv, d2.id()),
                dispatch.assignment(moderator, ready.toUpperCase(Locale.ROOT), version, d2.id()))) {
            assertError(answer, 404, "NOT_FOUND");
            assertThat(withoutRequestId(answer)).as("upper-cased real id as the Ticket 34 detail 404")
                    .isEqualTo(withoutRequestId(detail404));
        }
        assertThat(dispatch.written(ready)).isEqualTo(before);
        assertThat(dispatch.written(confirmed)).isEqualTo(confirmedBefore);
        assertThat(StaffOrderIT.detail(dispatch.ready(moderator, confirmed, cv, d2.id())))
                .containsEntry("status", READY);                               // positive controls
        dispatch.pickedUp(d1, ready);
    }

    // IT-40-05: exact bodies, the limit, the media type, path forms (K16)
    @Test
    void bodiesAreExactAndPathsAreCanonical() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        String confirmed = dispatch.confirmed(PLAIN, null, moderator).id();
        String ready = dispatch.readyOrder(PLAIN, null, moderator, d1).id();
        long cv = review.version(confirmed);
        long rv = review.version(ready);
        var before = List.of(dispatch.written(confirmed), dispatch.written(ready));

        var pickupBodies = new ArrayList<Object>(List.of(Map.of(), Map.of("version", -1), Map.of("version", "1"),
                Map.of("version", 1.5), "{}", "[]", "null", "not json", "{\"version\":"));
        for (String key : List.of("actor", "status", "deliveryPersonId", "contentsRevision")) {
            pickupBodies.add(Map.of("version", rv, key, key.equals("deliveryPersonId") ? d1.id().toString() : "X"));
        }
        for (Object body : pickupBodies) {
            assertError(dispatch.pickup(d1.session(), ready, body), 400, "INVALID_REQUEST");
        }

        var commandBodies = new ArrayList<Map<String, Object>>();
        commandBodies.add(Map.of("version", cv));
        commandBodies.add(Map.of("deliveryPersonId", d2.id().toString()));
        commandBodies.add(DispatchTestApi.readyBody(cv, null));
        commandBodies.add(DispatchTestApi.readyBody(cv, d2.id().toString().toUpperCase(Locale.ROOT)));
        commandBodies.add(DispatchTestApi.readyBody(cv, "not-a-uuid"));
        commandBodies.add(DispatchTestApi.readyBody(cv, d2.id().toString().replace("-", "")));
        var extra = new LinkedHashMap<>(DispatchTestApi.readyBody(cv, d2.id()));
        extra.put("actor", moderator.userId().toString());
        commandBodies.add(extra);
        var numeric = new HashMap<String, Object>();
        numeric.put("version", cv);
        numeric.put("deliveryPersonId", 7);
        commandBodies.add(numeric);
        for (Object version : new Object[]{-1, "1", null, 1.5}) {
            var body = new LinkedHashMap<String, Object>();
            body.put("version", version);
            body.put("deliveryPersonId", d2.id().toString());
            commandBodies.add(body);
        }
        for (var body : commandBodies) {
            assertError(dispatch.ready(moderator, confirmed, body), 400, "INVALID_REQUEST");
            assertError(dispatch.assignment(moderator, ready, body), 400, "INVALID_REQUEST");
        }

        String pad = "x".repeat(17_000);
        var paths = Map.of(STAFF_ORDERS + "/" + confirmed + "/ready", moderator,
                STAFF_ORDERS + "/" + ready + "/assignment", moderator,
                DELIVERY_ORDERS + "/" + ready + "/pickup", d1.session());
        for (var entry : paths.entrySet()) {
            String oversized = "{\"version\":1,\"pad\":\"" + pad + "\"}";
            assertError(api.send("POST", entry.getKey(), entry.getValue(), oversized), 400, "INVALID_REQUEST");
            assertError(api.application().send("POST", entry.getKey(), Map.of("Authorization",
                    "Bearer " + entry.getValue().token(), "Content-Type", "text/plain"), "{\"version\":1}"), 415,
                    "INVALID_REQUEST");
            String path = entry.getKey();
            var actor = entry.getValue();
            int slash = path.lastIndexOf('/');
            String base = path.substring(0, slash);
            String command = path.substring(slash);
            assertThat(raw("POST", path + "/", actor, "{\"version\":1}").statusCode()).as(path + "/").isEqualTo(403);
            for (String form : List.of(base + "%2F" + command.substring(1), base + "/../" + base.substring(
                    base.lastIndexOf('/') + 1) + command, path + "%00", path + "%2F")) {
                assertThat(raw("POST", form, actor, "{\"version\":1}").statusCode()).as("path form").isEqualTo(400);
            }
        }
        assertThat(List.of(dispatch.written(confirmed), dispatch.written(ready))).as("nothing stored")
                .isEqualTo(before);

        assertThat(StaffOrderIT.detail(dispatch.ready(moderator, confirmed, cv, d2.id())))
                .containsEntry("status", READY);                                // positive controls
        dispatch.pickedUp(d1, ready);
    }

    // IT-40-05: logs (K17)
    @Test
    void logsHoldNoRecipientContentsTrackingNumberOrToken(CapturedOutput output) throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        var customer = notifications.customer(true);
        var order = dispatch.readyOrder(PLAIN, customer.actor(), moderator, d1);
        var staff = review.detail(moderator, order.id());
        var secrets = new ArrayList<String>(List.of(order.tracking(), customer.mobile(), customer.email(),
                d1.session().token(), d2.session().token(), moderator.token()));
        object(staff.get("delivery")).values().forEach(value -> secrets.add((String) value));
        items(staff, "lines").forEach(line -> secrets.add((String) line.get("name")));

        assertError(dispatch.pickup(d2.session(), order.id(), order.version()), 404, "NOT_FOUND");
        assertError(dispatch.ready(moderator, order.id(), order.version(), d2.id()), 409, "STALE_UPDATE");
        assertError(dispatch.assignment(moderator, order.id(), order.version(), d1.id()), 409, "STALE_UPDATE");
        assertError(dispatch.pickup(d1.session(), order.id(), "{\"version\":"), 400, "INVALID_REQUEST");
        dispatch.deliveryItems(d1.session(), READY);
        dispatch.pickedUp(d1, order.id());
        assertError(dispatch.pickup(d1.session(), order.id(), review.version(order.id())), 409, "STALE_UPDATE");
        notifications.drain();

        assertThat(output.getAll()).contains("\"message\":\"HTTP response status=");
        ApiAssertions.assertOmits("captured output", output.getAll(), secrets);
    }

    /** The new routes for {@code actor}: the staff ones answer {@code staff*}, the delivery ones {@code delivery*}. */
    private void assertEveryRoute(CatalogTestApi.Actor actor, String confirmed, String ready, DispatchTestApi.Person d2,
                                  int staffStatus, String staffCode, int deliveryStatus, String deliveryCode)
            throws Exception {
        assertStaffRoutes(actor, confirmed, ready, d2, staffStatus, staffCode);
        assertError(dispatch.deliveryOrders(actor, "?status=" + READY), deliveryStatus, deliveryCode);
        assertError(dispatch.pickup(actor, ready, review.version(ready)), deliveryStatus, deliveryCode);
    }

    private void assertStaffRoutes(CatalogTestApi.Actor actor, String confirmed, String ready,
                                   DispatchTestApi.Person d2, int status, String code) throws Exception {
        assertError(dispatch.deliveryPeopleResponse(actor), status, code);
        assertError(dispatch.ready(actor, confirmed, review.version(confirmed), d2.id()), status, code);
        assertError(dispatch.assignment(actor, ready, review.version(ready), d2.id()), status, code);
    }

    private static Map<String, Object> withoutRequestId(HttpResponse<String> response) {
        var body = new HashMap<>(json(response));
        body.remove("requestId");
        return body;
    }

    /** A request sent byte for byte: the path is not normalized and no header contract is asserted. */
    private HttpResponse<String> raw(String method, String path, CatalogTestApi.Actor actor, String body)
            throws Exception {
        String origin = api.application().uri("/").toString();
        var uri = URI.create(origin.substring(0, origin.length() - 1) + path);
        try (var client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build()) {
            var request = HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(10)).method(method,
                    HttpRequest.BodyPublishers.ofByteArray(body.getBytes(StandardCharsets.UTF_8)));
            if (actor != null) request.header("Authorization", "Bearer " + actor.token());
            request.header("Content-Type", "application/json");
            return client.send(request.build(), HttpResponse.BodyHandlers.ofString());
        }
    }
}
