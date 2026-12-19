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
import org.springframework.web.servlet.handler.HandlerMappingIntrospector;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

import static bd.mediwish.catalog.AccountClosureTestApi.ACTIVE;
import static bd.mediwish.catalog.AccountClosureTestApi.CLOSING;
import static bd.mediwish.catalog.AccountClosureTestApi.VIEW_KEYS;
import static bd.mediwish.catalog.AccountClosureTestApi.view;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 46 IT-46-05 security (@cross-03-46, @cross-08-46): authentication and the check order of
 * {@code POST} and {@code GET /api/user/me/closure}, role refusal without any write or count, the shared attempt limit,
 * hostile bodies and paths, the route inventory, and the log and response content. Fresh users throughout.
 */
@Tag("integration")
@Tag("security")
@ExtendWith(OutputCaptureExtension.class)
@DisplayName("IT-46-05 account closure security (@cross-03-46, @cross-08-46)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class AccountClosureSecurityIT {
    private static final String WRONG = "Wrong-password-1";

    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private AccountClosureTestApi closure;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        closure = new AccountClosureTestApi(checkout);
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    @BeforeEach
    void resetProviders() { ControlledNotificationProviders.reset(); }

    @AfterEach
    void drain() throws Exception { notifications.drain(); }

    // IT-46-05 authentication
    @Test
    @DisplayName("IT-46-05 no credential, a bad token, a revoked session and a guest cookie are 401 and nothing is written")
    void unauthenticatedRequestsAreRefused() throws Exception {
        var k = closure.customer();
        var before = closure.fingerprint(k.id());
        String body = "{\"currentPassword\":\"" + k.password() + "\"}";

        assertError(closure.raw(null, "application/json", body), 401, "AUTHENTICATION_REQUIRED");
        assertError(api.application().send("GET", AccountClosureTestApi.CLOSURE, Map.of(), null), 401,
                "AUTHENTICATION_REQUIRED");
        assertError(api.application().send("POST", AccountClosureTestApi.CLOSURE, Map.of(
                "Authorization", "Bearer not-a-token", "Content-Type", "application/json"), body), 401,
                "AUTHENTICATION_REQUIRED");

        var guest = closure.guestOrder(AccountClosureTestApi.newMobile());
        String cookie = CheckoutApi.accessCookie(checkout.lookupGuest(guest.tracking(), guest.guestPassword()));
        var withCookie = Map.of("Cookie", "MW_GUEST_ORDER=" + cookie, "Content-Type", "application/json");
        assertError(api.application().send("POST", AccountClosureTestApi.CLOSURE, withCookie, body), 401,
                "AUTHENTICATION_REQUIRED");
        assertError(api.application().send("GET", AccountClosureTestApi.CLOSURE, withCookie, null), 401,
                "AUTHENTICATION_REQUIRED");

        var revoked = closure.customer();
        assertThat(closure.logout(revoked).statusCode()).isEqualTo(204);
        assertError(closure.request(revoked.actor(), revoked.password()), 401, "AUTHENTICATION_REQUIRED");
        assertError(closure.progress(revoked.actor()), 401, "AUTHENTICATION_REQUIRED");

        assertThat(closure.closureState(k.id()).accountState()).isEqualTo(ACTIVE);
        assertThat(closure.closureState(revoked.id()).accountState()).isEqualTo(ACTIVE);
        assertThat(closure.fingerprint(k.id())).isEqualTo(before);
    }

    // IT-46-05 the token's own user
    @Test
    @DisplayName("IT-46-05 the token closes only its own account; a body naming another user or username is 400")
    void theTokenClosesOnlyItsOwnAccount() throws Exception {
        var a = closure.customer();
        var b = closure.customer();
        closure.review.plain(a.actor());                  // Ticket 47: one open Order, so the request still waits (openItems 1)
        for (String key : List.of("userId", "username")) {
            var body = new java.util.LinkedHashMap<String, Object>(AccountClosureTestApi.body(a.password()));
            body.put(key, key.equals("userId") ? b.id().toString() : b.username());
            assertError(closure.send(a.actor(), body), 400, "INVALID_REQUEST");
        }
        assertThat(closure.closureState(b.id()).accountState()).isEqualTo(ACTIVE);

        view(closure.request(a.actor(), a.password()), CLOSING, 1);
        assertThat(closure.closureState(a.id()).accountState()).isEqualTo(CLOSING);
        assertThat(closure.closureState(b.id())).isEqualTo(new AccountClosureTestApi.ClosureState(ACTIVE, null));
        assertThat(closure.attempts(b.id())).isZero();
    }

    // IT-46-05 roles
    @Test
    @DisplayName("IT-46-05 Admin, Moderator and DeliveryPerson with the right password get 403 on both routes with nothing written, counted or audited")
    void staffAreRefusedWithoutAnyEffect() throws Exception {
        for (String role : List.of("ADMIN", "MODERATOR", "DELIVERY_PERSON")) {
            var staff = closure.staff(role);                                           // a known password, signed in
            var actor = staff.actor();
            var before = closure.fingerprint(staff.id());
            assertError(closure.request(actor, staff.password()), 403, "ACCESS_DENIED");   // the right password: 403 anyway
            assertError(closure.request(actor, WRONG), 403, "ACCESS_DENIED");              // and a wrong one is not counted
            assertError(closure.progress(actor), 403, "ACCESS_DENIED");
            assertThat(closure.closureState(staff.id())).as(role).isEqualTo(
                    new AccountClosureTestApi.ClosureState(ACTIVE, null));
            assertThat(closure.attempts(staff.id())).as("%s: not counted", role).isZero();
            assertThat(closure.auditTotal(staff.id())).as("%s: no audit row", role).isZero();
            assertThat(closure.fingerprint(staff.id())).as("%s: nothing written", role).isEqualTo(before);
        }
        var control = closure.customer();
        closure.review.plain(control.actor());            // Ticket 47: one open Order, so the request still waits
        view(closure.progress(control.actor()), ACTIVE, 1);
        view(closure.request(control.actor(), control.password()), CLOSING, 1);
    }

    // IT-46-05 routes
    @Test
    @DisplayName("IT-46-05 the route inventory lists exactly GET and POST; other methods are refused and write nothing")
    void onlyGetAndPostExist() throws Exception {
        Set<String> routes = api.application().bean(HandlerMappingIntrospector.class).getHandlerMappings().stream()
                .filter(RequestMappingHandlerMapping.class::isInstance).map(RequestMappingHandlerMapping.class::cast)
                .flatMap(mapping -> mapping.getHandlerMethods().keySet().stream())
                .flatMap(info -> info.getPatternValues().stream()
                        .filter(path -> path.contains("closure"))
                        .flatMap(path -> info.getMethodsCondition().getMethods().stream()
                                .map(method -> method.name() + " " + path)))
                .collect(Collectors.toSet());
        assertThat(routes).containsExactlyInAnyOrder("GET " + AccountClosureTestApi.CLOSURE,
                "POST " + AccountClosureTestApi.CLOSURE);

        var k = closure.customer();
        var before = closure.fingerprint(k.id());
        for (String method : List.of("PUT", "PATCH", "DELETE")) {
            var response = api.send(method, AccountClosureTestApi.CLOSURE, k.actor(),
                    AccountClosureTestApi.body(k.password()));
            assertThat(response.statusCode()).as("%s is denied by the route table, not a 405 or a 404", method)
                    .isEqualTo(403);
        }
        assertThat(closure.closureState(k.id()).accountState()).isEqualTo(ACTIVE);
        assertThat(closure.fingerprint(k.id())).isEqualTo(before);
    }

    // IT-46-05 limit
    @Test
    @DisplayName("IT-46-05 the shared limit of 5 gives 429 TOO_MANY_ATTEMPTS, counted with profile attempts; the right password is refused")
    void theAttemptLimitIsSharedWithProfileConfirmations() throws Exception {
        var k = closure.customer();
        assertError(closure.request(k.actor(), WRONG), 400, "CURRENT_PASSWORD_INVALID");
        assertError(closure.request(k.actor(), WRONG), 400, "CURRENT_PASSWORD_INVALID");
        assertError(closure.editMobileWith(k.actor(), WRONG), 400, "CURRENT_PASSWORD_INVALID");   // Ticket 11 route
        assertError(closure.editMobileWith(k.actor(), WRONG), 400, "CURRENT_PASSWORD_INVALID");
        assertError(closure.request(k.actor(), WRONG), 400, "CURRENT_PASSWORD_INVALID");
        assertThat(closure.attempts(k.id())).isEqualTo(5);

        assertError(closure.request(k.actor(), WRONG), 429, "TOO_MANY_ATTEMPTS");
        assertError(closure.request(k.actor(), k.password()), 429, "TOO_MANY_ATTEMPTS");
        assertError(closure.editMobileWith(k.actor(), k.password()), 429, "TOO_MANY_ATTEMPTS");
        assertThat(closure.closureState(k.id())).isEqualTo(new AccountClosureTestApi.ClosureState(ACTIVE, null));
        assertThat(closure.audits(k.id(), "CURRENT_PASSWORD_FAILED")).isEqualTo(5);
    }

    // IT-46-05 hostile bodies
    @Test
    @DisplayName("IT-46-05 broken JSON and control characters: 400 for broken JSON (not counted), counted wrong password, never 500; none reaches the log")
    void hostileBodiesNeverReachA500(CapturedOutput output) throws Exception {
        var k = closure.customer();
        String marker = marker();
        for (String broken : List.of("{\"currentPassword\":\"" + marker, "{\"currentPassword\":\"" + marker + "\"} trailing",
                "{\"currentPassword\":\"" + marker + "\"}{}", "{'currentPassword':'" + marker + "'}", "\u0000" + marker)) {
            assertError(closure.send(k.actor(), broken), 400, "INVALID_REQUEST");
        }
        assertThat(closure.attempts(k.id())).as("invalid JSON is not counted").isZero();

        // A 1 KiB password is over the 128-character cap: a bad body, not counted.
        String long1KiB = marker + "k".repeat(1024);
        assertError(closure.request(k.actor(), long1KiB), 400, "INVALID_REQUEST");
        assertThat(closure.attempts(k.id())).as("an over-long password is not counted").isZero();

        // Control and unpaired-surrogate characters are a wrong password: counted, 400, never a server error.
        var observed = new ArrayList<String>();
        for (String text : List.of("\\u0001", "\\ud800")) {
            var response = closure.send(k.actor(), "{\"currentPassword\":\"" + text + marker + "\"}");
            observed.add(text + "=" + response.statusCode());
            assertError(response, 400, "CURRENT_PASSWORD_INVALID");
            assertOmits(response, List.of(marker));
        }
        System.out.println("Ticket 46 IT-46-05 control-character passwords: " + observed);
        assertThat(closure.attempts(k.id())).isEqualTo(2);
        assertThat(closure.closureState(k.id()).accountState()).isEqualTo(ACTIVE);

        assertThat(output.getAll()).as("positive control: the API log is captured")
                .contains("\"message\":\"HTTP response status=");
        assertOmits("captured output", output.getAll(), List.of(marker, long1KiB, k.password(), k.actor().token()));
    }

    // IT-46-05 media type and size
    @Test
    @DisplayName("IT-46-05 text/plain or no content type is 415; a body over 16 KiB is 400 with or without a token; none reaches the log")
    void mediaTypeAndBodySize(CapturedOutput output) throws Exception {
        var k = closure.customer();
        String marker = marker();
        String body = "{\"currentPassword\":\"" + k.password() + "\"}";
        assertError(closure.raw(k.actor(), "text/plain", body), 415, "INVALID_REQUEST");
        assertError(closure.raw(k.actor(), null, body), 415, "INVALID_REQUEST");
        assertError(closure.raw(k.actor(), "application/x-www-form-urlencoded", body), 415, "INVALID_REQUEST");

        // Padding past 16 KiB made of the marker, inside a JSON string value.
        String padding = marker.repeat(17 * 1024 / marker.length() + 1);
        assertThat(padding.length()).isGreaterThan(16 * 1024);
        String padded = "{\"currentPassword\":\"" + k.password() + "\",\"pad\":\"" + padding + "\"}";
        assertError(closure.raw(k.actor(), "application/json", padded), 400, "INVALID_REQUEST");
        assertError(closure.raw(null, "application/json", padded), 400, "INVALID_REQUEST");

        assertThat(closure.closureState(k.id()).accountState()).isEqualTo(ACTIVE);
        assertThat(closure.attempts(k.id())).isZero();
        assertThat(output.getAll()).as("positive control: the API log is captured")
                .contains("\"message\":\"HTTP response status=");
        assertOmits("captured output", output.getAll(), List.of(marker, k.password(), k.actor().token()));
    }

    // IT-46-05 paths
    @Test
    @DisplayName("IT-46-05 a trailing slash is 403; encoded slash, dot segments, NUL and path parameters are refused by the firewall with 400")
    void encodedPathsAreRefused() throws Exception {
        var k = closure.customer();
        closure.review.plain(k.actor());                  // Ticket 47: one open Order, so the control request still waits
        var before = closure.fingerprint(k.id());
        String body = "{\"currentPassword\":\"" + k.password() + "\"}";
        assertThat(rawPost(AccountClosureTestApi.CLOSURE + "/", k.actor(), body).statusCode()).as("trailing slash")
                .isEqualTo(403);
        for (String path : List.of("/api/user/me%2Fclosure", "/api/user/me/closure%2F", "/api/user/me/../me/closure",
                "/api/user/me/%2e%2e/me/closure", "/api/user/me/closure%00", "/api/user/me/closure;x=1")) {
            assertThat(rawPost(path, k.actor(), body).statusCode()).as("path " + path).isEqualTo(400);
        }
        assertThat(closure.closureState(k.id())).isEqualTo(new AccountClosureTestApi.ClosureState(ACTIVE, null));
        assertThat(closure.fingerprint(k.id())).isEqualTo(before);
        view(closure.request(k.actor(), k.password()), CLOSING, 1);                    // control: the real route works
    }

    // IT-46-05 content
    @Test
    @DisplayName("IT-46-05 responses have exact key sets and carry no secret, mobile, email or Tracking Number")
    void responsesHoldNoSecrets() throws Exception {
        var f = closure.closingFixture();
        var secrets = secretsOf(f);

        var wrong = closure.request(f.k(), WRONG);
        assertError(wrong, 400, "CURRENT_PASSWORD_INVALID");
        assertOmits(wrong, secrets);
        var ok = closure.request(f.k(), f.s1().password());
        assertThat(json(ok).keySet()).containsExactlyInAnyOrderElementsOf(VIEW_KEYS);
        assertOmits(ok, secrets);
        var again = closure.request(f.k(), f.s1().password());
        assertError(again, 409, "ACCOUNT_CLOSING");
        assertOmits(again, secrets);
        var read = closure.progress(f.k());
        assertThat(json(read).keySet()).containsExactlyInAnyOrderElementsOf(VIEW_KEYS);
        assertOmits(read, secrets);
    }

    // IT-46-05 logs
    @Test
    @DisplayName("IT-46-05 the log holds no password, token, cookie, mobile, email, address or Tracking Number")
    void logsHoldNoSecrets(CapturedOutput output) throws Exception {
        var f = closure.closingFixture();
        var secrets = new ArrayList<>(secretsOf(f));

        closure.request(f.k(), WRONG);
        closure.request(f.k(), f.s1().password());
        closure.request(f.k(), f.s1().password());
        closure.progress(f.k());
        closure.request(f.s2().actor(), WRONG);

        assertThat(output.getAll()).as("positive control: the API log is captured")
                .contains("\"message\":\"HTTP response status=");
        assertOmits("captured output", output.getAll(), secrets);
    }

    /** A distinctive text a log or an answer must never hold. */
    private static String marker() { return "closure-marker-" + UUID.randomUUID().toString().substring(0, 8); }

    private List<String> secretsOf(AccountClosureTestApi.Fixture f) throws Exception {
        var secrets = new ArrayList<String>();
        secrets.add(f.s1().password());
        secrets.add(WRONG);
        secrets.add(f.k().token());
        secrets.add(f.s2().actor().token());
        secrets.add(f.s1().refreshToken());
        secrets.add(f.s2().refreshToken());
        secrets.add(f.mobile());
        for (var order : f.orders()) secrets.add(order.tracking());
        var profile = closure.profile(f.k());
        if (profile.get("email") != null) secrets.add(String.valueOf(profile.get("email")));
        secrets.add(CheckoutApi.address().get("addressLine").toString());
        return secrets;
    }

    /** A POST sent byte for byte: the path is not normalized. */
    private HttpResponse<String> rawPost(String path, CatalogTestApi.Actor actor, String body) throws Exception {
        String origin = api.application().uri("/").toString();
        var uri = URI.create(origin.substring(0, origin.length() - 1) + path);
        try (var client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build()) {
            var request = HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(10))
                    .POST(HttpRequest.BodyPublishers.ofByteArray(body.getBytes(StandardCharsets.UTF_8)));
            request.header("Authorization", "Bearer " + actor.token());
            request.header("Content-Type", "application/json");
            return client.send(request.build(), HttpResponse.BodyHandlers.ofString());
        }
    }
}
