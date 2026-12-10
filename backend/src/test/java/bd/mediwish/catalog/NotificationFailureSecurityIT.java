package bd.mediwish.catalog;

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
import java.util.List;
import java.util.Locale;
import java.util.UUID;

import static bd.mediwish.catalog.ControlledNotificationProviders.ACCEPT;
import static bd.mediwish.catalog.ControlledNotificationProviders.REJECT;
import static bd.mediwish.catalog.ControlledNotificationProviders.UNKNOWN;
import static bd.mediwish.catalog.NotificationTestApi.message;
import static bd.mediwish.catalog.NotificationTestApi.secretForms;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 52 IT-52-03 (AC1, AC3; C11, C13, C16): the denied-path matrix of both reads (the per-Order customer messages
 * and {@code ?messages=FAILED}), what their bodies never carry, and what the logs never carry. The follow-up matrix is
 * IT-52-09. Every refusal is paired with an accepted read by the right actor.
 */
@Tag("integration")
@Tag("security")
@ExtendWith(OutputCaptureExtension.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class NotificationFailureSecurityIT {
    private static final String NOTE = "Lost password; caller confirmed address and items.";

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
        admin = api.actor("ADMIN");
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    @BeforeEach
    void isolate() throws Exception { notifications.drain(); }

    @AfterEach
    void drainAfter() throws Exception { notifications.drain(); }

    @Test
    @DisplayName("IT-52-03 @cross-03-52 @cross-08-52 no, signed-out or revoked session 401; Customer, DeliveryPerson 403")
    void wrongActorsAreRefused() throws Exception {
        var owner = dispatch.person("CUSTOMER");
        var assignee = dispatch.deliveryPerson();
        var ready = dispatch.readyOrder(DispatchTestApi.Kind.PLAIN, owner.session(), moderator, assignee);
        notifications.drain();
        dispatch.pickedUp(assignee, ready.id());
        notifications.drain();
        notifications.seedOutcome(ready.tracking(), "ORDER_OUT_FOR_DELIVERY", "SMS", "FAILED", "REJECTED");

        var signedOut = dispatch.person("MODERATOR");
        assertThat(api.database().update("UPDATE user_sessions SET revoked_at = now(), revoked_reason = 'logout' "
                + "WHERE user_id = ? AND revoked_at IS NULL", signedOut.id())).as("one session revoked").isOne();
        var revoked = dispatch.person("ADMIN");
        assertThat(api.database().update("UPDATE user_sessions SET revoked_at = now(), revoked_reason = 'logout' "
                + "WHERE user_id = ? AND revoked_at IS NULL", revoked.id())).as("one session revoked").isOne();
        var deliveries = notifications.deliveryFingerprint(ready.tracking());

        for (var read : reads(ready.id())) {
            for (var actor : new CatalogTestApi.Actor[] {null, signedOut.session(), revoked.session()}) {
                var refused = api.send("GET", read, actor, null);
                assertError(refused, 401, "AUTHENTICATION_REQUIRED");
                assertOmits(refused, List.of(ready.tracking(), ready.id()));
            }
            for (var actor : List.of(owner.session(), assignee.session())) {
                var refused = api.send("GET", read, actor, null);
                assertError(refused, 403, "ACCESS_DENIED");
                assertOmits(refused, List.of(ready.tracking(), ready.id()));
            }
        }
        assertThat(notifications.deliveryFingerprint(ready.tracking())).isEqualTo(deliveries);

        var shown = notifications.staffMessages(moderator, ready.id());                    // positive controls
        assertThat(message(shown, "ORDER_OUT_FOR_DELIVERY", "SMS")).containsEntry("reason", "REFUSED");
        assertThat(notifications.listed(admin, ready.tracking())).isTrue();
    }

    @Test
    @DisplayName("IT-52-03 @cross-08-52 a Moderator demoted after sign-in is refused at the next request")
    void aDemotedModeratorIsRefused() throws Exception {
        var order = refusedGuestOrder();
        var demoted = dispatch.person("MODERATOR");
        assertThat(notifications.messagesResponse(demoted.session(), order.id()).statusCode()).isEqualTo(200);
        dispatch.changeRole(admin, demoted.id(), "CUSTOMER");
        try {
            for (var read : reads(order.id().toString())) {
                var refused = api.send("GET", read, demoted.session(), null);
                assertThat(refused.statusCode()).as(read).isIn(401, 403);
                assertOmits(refused, List.of(order.tracking()));
            }
            assertThat(notifications.messagesResponse(admin, order.id()).statusCode()).as("positive control")
                    .isEqualTo(200);
        } finally {
            dispatch.changeRole(admin, demoted.id(), "MODERATOR");
        }
    }

    @Test
    @DisplayName("IT-52-03 unknown, malformed and odd Order ids answer as the detail 404, or the firewall 400")
    void unknownOrderIdsAreNotFound() throws Exception {
        var order = refusedGuestOrder();
        String id = order.id().toString();
        for (String path : List.of(UUID.randomUUID().toString(), "not-a-uuid", id.toUpperCase(Locale.ROOT))) {
            var missing = notifications.messagesResponse(moderator, path);
            assertError(missing, 404, "NOT_FOUND");
            assertOmits(missing, List.of(path));
            assertThat(withoutRequestId(missing)).as("as the detail 404")
                    .isEqualTo(withoutRequestId(checkout.staffDetail(moderator, path)));
        }

        String base = CheckoutApi.STAFF_ORDERS + "/" + id;
        for (String form : List.of(CheckoutApi.STAFF_ORDERS + "/" + id.substring(0, 8) + "%2F" + id.substring(9)
                + "/customer-messages", base + "%2Fcustomer-messages", base + "/../" + id + "/customer-messages",
                base + "/customer-messages%00", base + "/customer-messages%2F")) {
            var answer = raw("GET", form, moderator, null);
            assertThat(answer.statusCode()).as(form).isEqualTo(400);                     // the firewall
            assertThat(answer.body()).doesNotContain(order.tracking());
        }
        // A trailing slash stays outside the matcher: deny-by-default, as the sibling commands (IT-37).
        var slashGet = raw("GET", base + "/customer-messages/", moderator, null);
        assertThat(slashGet.statusCode()).as("GET trailing slash").isEqualTo(401);
        assertThat(slashGet.body()).doesNotContain(order.tracking());
        var slashPost = raw("POST", base + "/customer-messages/", moderator, "{}");
        assertThat(slashPost.statusCode()).as("POST trailing slash").isEqualTo(403);
        assertThat(slashPost.body()).doesNotContain(order.tracking());
        assertThat(notifications.staffMessages(moderator, id)).isNotNull();             // positive control
    }

    @Test
    @DisplayName("IT-52-03 a query string on the per-Order read is ignored: the same body, no extra field")
    void aQueryStringIsIgnored() throws Exception {
        var order = refusedGuestOrder();
        var plain = notifications.messagesResponse(moderator, order.id());
        NotificationTestApi.messagesBody(plain);
        for (String query : List.of("?x=1", "?include=payload", "?include=payload&fields=text,recipient")) {
            var withQuery = api.send("GET", NotificationTestApi.messagesPath(order.id()) + query, moderator, null);
            NotificationTestApi.messagesBody(withQuery);
            assertThat(withQuery.body()).as(query).isEqualTo(plain.body());
        }
    }

    @Test
    @DisplayName("IT-52-03 invalid failed-list parameters are 400 INVALID_REQUEST with nothing echoed")
    void invalidListParametersAreRefused() throws Exception {
        String marker = "zz" + PublicCatalogIT.token().toLowerCase(Locale.ROOT);
        for (String query : List.of("?messages=SENT", "?messages=", "?messages=failed", "?messages=" + marker,
                "?messages=FAILED&status=PLACED", "?messages=FAILED&review=PENDING",
                "?messages=FAILED&messages=FAILED", "?messages=FAILED&page=-1", "?messages=FAILED&page=abc",
                "?messages=FAILED&page=99999999999", "?messages=FAILED&page=0&page=1",
                "?messages=FAILED&include=payload")) {
            var refused = notifications.affectedResponse(moderator, query);
            assertError(refused, 400, "INVALID_REQUEST");
            assertOmits(refused, List.of(marker, "payload", "SENT"));
        }
        assertThat(notifications.affectedPage(moderator, 0)).containsEntry("page", 0);   // positive control
    }

    @Test
    @DisplayName("IT-52-03 methods other than GET on customer-messages are refused and write nothing")
    void otherMethodsAreRefused() throws Exception {
        var order = refusedGuestOrder();
        var deliveries = notifications.deliveryFingerprint(order.tracking());
        int calls = ControlledNotificationProviders.calls().size();
        for (String method : List.of("POST", "PUT", "PATCH", "DELETE")) {
            var answer = raw(method, NotificationTestApi.messagesPath(order.id()), moderator, "{}");
            assertThat(answer.statusCode()).as(method).isIn(401, 403, 404, 405);
        }
        assertThat(notifications.deliveryFingerprint(order.tracking())).isEqualTo(deliveries);
        assertThat(ControlledNotificationProviders.calls()).hasSize(calls);
        assertThat(notifications.staffMessages(moderator, order.id())).isNotNull();       // positive control
    }

    @Test
    @DisplayName("IT-52-03 @cross-13-52 @cross-32-52 @cross-45-52 bodies and logs carry no payload, contact or secret")
    void bodiesAndLogsCarryNoSecret(CapturedOutput output) throws Exception {
        checkout.setPasswordEmail(true);
        String product = checkout.product("12.00");

        // G: Ticket 32 password email sent, Ticket 45 password regenerated, then its SMS refused.
        var guest = GuestPasswordEmailIT.place(checkout, product, GuestPasswordEmailIT.email());
        UUID guestId = notifications.orderId(guest.tracking());
        assertThat(GuestPasswordEmailIT.send(checkout, guest, UUID.randomUUID()).statusCode()).isEqualTo(200);
        var regenerated = GuestPasswordRegenerationIT.result(checkout.regenerateGuestPassword(moderator, guestId,
                GuestPasswordRegenerationIT.command(UUID.randomUUID(), 1, List.of("PRODUCTS", "ADDRESS"), "VERIFIED",
                        NOTE)));
        ControlledNotificationProviders.script("SMS", REJECT);
        notifications.runOnce(t0());
        assertThat(notifications.delivery(guest.tracking(), "SMS").state()).isEqualTo("FAILED");

        // H: its password email refused by the provider; its SMS sent. A password email never lists an Order.
        var quiet = GuestPasswordEmailIT.place(checkout, product, GuestPasswordEmailIT.email());
        // reset() clears the recorded calls: keep each batch so G's SMS and the password emails are scanned too.
        var calls = new ArrayList<>(ControlledNotificationProviders.calls());
        ControlledNotificationProviders.reset();
        ControlledNotificationProviders.script("EMAIL", REJECT);
        assertThat(GuestPasswordEmailIT.send(checkout, quiet, UUID.randomUUID()).statusCode()).isEqualTo(200);
        calls.addAll(ControlledNotificationProviders.calls());
        ControlledNotificationProviders.reset();
        notifications.runOnce(t0());

        // K: an account Order with email: SMS uncertain, EMAIL refused.
        var customer = notifications.customer(true);
        var account = notifications.accountOrder(customer.actor());
        ControlledNotificationProviders.script("SMS", UNKNOWN, UNKNOWN, UNKNOWN, UNKNOWN, UNKNOWN);
        ControlledNotificationProviders.script("EMAIL", REJECT);
        notifications.driveToTerminal(account.tracking(), "SMS", t0());
        ControlledNotificationProviders.script("SMS", ACCEPT);
        UUID accountId = notifications.orderId(account.tracking());

        calls.addAll(ControlledNotificationProviders.calls());
        assertThat(calls).as("G's SMS and both password emails are among the scanned calls")
                .filteredOn(call -> call.channel().equals("EMAIL")).hasSizeGreaterThanOrEqualTo(2);
        var secrets = new ArrayList<String>();
        for (var call : calls) {
            secrets.add(call.dedupeKey());
            secrets.add(call.recipient());
            if (call.subject() != null) secrets.add(call.subject());
            call.text().lines().filter(line -> line.length() >= 12).forEach(secrets::add);
        }
        secrets.addAll(secretForms(guest.password()));
        secrets.addAll(secretForms(regenerated.password()));
        secrets.addAll(List.of(guest.email(), quiet.email(), customer.email(), customer.mobile(),
                "880" + customer.mobile().substring(1), customer.actor().userId().toString(), account.tracking(),
                guest.tracking(), quiet.tracking(), NOTE));

        var guestBody = notifications.messagesResponse(moderator, guestId);
        assertThat(NotificationTestApi.messagesBody(guestBody)).containsEntry("totalItems", 1);
        var quietBody = notifications.messagesResponse(moderator, notifications.orderId(quiet.tracking()));
        assertThat(message(NotificationTestApi.messagesBody(quietBody), "ORDER_PLACED", "SMS"))
                .containsEntry("status", "SENT");
        var accountBody = notifications.messagesResponse(admin, accountId);
        assertThat(message(NotificationTestApi.messagesBody(accountBody), "ORDER_PLACED", "SMS"))
                .containsEntry("status", "UNCERTAIN");
        var list = notifications.affectedResponse(moderator, "?messages=FAILED&page=0");
        for (var response : List.of(guestBody, quietBody, accountBody)) {
            assertOmits(response, secrets);
            assertThat(response.body()).doesNotContainIgnoringCase("exception").doesNotContain("provider");
        }
        assertOmits("failed list", list.body(), secrets.stream().filter(secret -> !secret.startsWith("MW-")).toList());
        assertThat(notifications.listed(moderator, guest.tracking())).isTrue();
        assertThat(notifications.listed(moderator, quiet.tracking())).as("a password email never lists").isFalse();
        assertThat(notifications.listed(moderator, account.tracking())).isTrue();

        String logs = output.getAll();
        assertThat(logs).contains("\"message\":\"HTTP response status=");
        var logSecrets = new ArrayList<>(secrets);
        logSecrets.addAll(List.of(moderator.username(), admin.username(), quiet.tracking()));
        assertOmits("logs", logs, logSecrets);
    }

    // ---- helpers ----

    record Order(String tracking, UUID id) {}

    private Order refusedGuestOrder() throws Exception {
        var placed = notifications.guestOrder();
        ControlledNotificationProviders.script("SMS", REJECT);
        notifications.runOnce(t0());
        return new Order(placed.tracking(), notifications.orderId(placed.tracking()));
    }

    private static List<String> reads(Object orderId) {
        return List.of(NotificationTestApi.messagesPath(orderId), CheckoutApi.STAFF_ORDERS + "?messages=FAILED&page=0");
    }

    private static String withoutRequestId(HttpResponse<String> response) {
        return response.body().replaceAll("\"requestId\":\"[^\"]*\"", "\"requestId\":\"\"");
    }

    /** A request with the path exactly as given (no client normalization), Bearer only. */
    private HttpResponse<String> raw(String method, String path, CatalogTestApi.Actor actor, String body)
            throws Exception {
        String origin = api.application().uri("/").toString();
        var uri = URI.create(origin.substring(0, origin.length() - 1) + path);
        try (var client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build()) {
            var request = HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(10)).method(method,
                    body == null ? HttpRequest.BodyPublishers.noBody()
                            : HttpRequest.BodyPublishers.ofByteArray(body.getBytes(StandardCharsets.UTF_8)));
            if (actor != null) request.header("Authorization", "Bearer " + actor.token());
            if (body != null) request.header("Content-Type", "application/json");
            return client.send(request.build(), HttpResponse.BodyHandlers.ofString());
        }
    }
}
