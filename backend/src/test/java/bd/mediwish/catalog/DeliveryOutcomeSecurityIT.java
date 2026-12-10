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
import java.util.Map;
import java.util.UUID;

import static bd.mediwish.catalog.CheckoutApi.STAFF_ORDERS;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.FAILED;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.NOTE;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.failedBody;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.versionBody;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.DispatchTestApi.DELIVERY_ORDERS;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.catalog.DispatchTestApi.OUT;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 41 IT-41-05 (AC1, AC6): the single owner of the outcome denied-path matrix on real PostgreSQL. Anonymous and
 * signed-out callers get {@code 401}; Customers {@code 403} on every new route and DeliveryPeople on the staff ones;
 * a guest cookie alone {@code 401}; a non-assignee, an unknown and a malformed id the identical {@code 404}; exact
 * bodies and the note rule ({@code 400}), the body limit, media type and path forms as Ticket 40; markup in a note is
 * stored and shown literally to staff and the assignee; the logs hold no note, recipient, contents, Tracking Number or
 * token. Every refusal writes nothing and is paired with an accepted command (positive control).
 */
@Tag("integration")
@Tag("security")
@DisplayName("IT-41-05 outcome security (@cross-03-41, @cross-08-41)")
@ExtendWith(OutputCaptureExtension.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class DeliveryOutcomeSecurityIT {
    private static final String MARKUP = "<img src=x onerror=alert(1)> & \"quoted\"";

    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private DeliveryOutcomeTestApi outcomes;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor admin;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        review = new ManualReviewTestApi(checkout);
        dispatch = new DispatchTestApi(review);
        outcomes = new DeliveryOutcomeTestApi(dispatch);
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

    // IT-41-05: 401, 403, guest cookie (@cross-03-41)
    @Test
    void routeLevelRefusalsWriteNothing() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        var out = outcomes.outOrder(PLAIN, null, moderator, d1);
        String failed = outcomes.failedOrder(PLAIN, null, moderator, d1).id();
        var before = List.of(outcomes.written(out.id()), outcomes.written(failed));

        assertEveryRoute(null, out.id(), failed, d2, 401, "AUTHENTICATION_REQUIRED", 401, "AUTHENTICATION_REQUIRED");
        var signedOut = dispatch.deliveryPerson();
        assertThat(api.database().update("UPDATE user_sessions SET revoked_at = now(), revoked_reason = 'logout' "
                + "WHERE user_id = ? AND revoked_at IS NULL", signedOut.id())).isPositive();
        assertEveryRoute(signedOut.session(), out.id(), failed, d2, 401, "AUTHENTICATION_REQUIRED", 401,
                "AUTHENTICATION_REQUIRED");

        var customer = dispatch.person("CUSTOMER").session();
        assertEveryRoute(customer, out.id(), failed, d2, 403, "ACCESS_DENIED", 403, "ACCESS_DENIED");
        for (var person : List.of(d1, d2)) {
            assertStaffRoutes(person.session(), out.id(), failed, d2, 403, "ACCESS_DENIED");
        }

        var lookup = checkout.lookupGuest(out.tracking(), out.guestPassword());
        assertThat(lookup.statusCode()).isEqualTo(204);
        var cookie = Map.of("Cookie", "MW_GUEST_ORDER=" + CheckoutApi.accessCookie(lookup),
                "Content-Type", "application/json");
        for (String command : List.of("/delivered", "/failed")) {
            assertError(api.application().send("POST", DELIVERY_ORDERS + "/" + out.id() + command, cookie,
                    "{\"version\":1,\"note\":\"x\"}"), 401, "AUTHENTICATION_REQUIRED");
        }
        assertThat(List.of(outcomes.written(out.id()), outcomes.written(failed))).as("refusals write nothing")
                .isEqualTo(before);

        DeliveryOutcomeTestApi.outcomeItem(outcomes.delivered(d1.session(), out.id(), review.version(out.id())));
        StaffOrderIT.detail(outcomes.returned(admin, failed, review.version(failed)));      // positive controls
    }

    // IT-41-05: identical 404s; a demoted assignee's old token (@cross-08-41)
    @Test
    void outsideVisibilityUnknownAndMalformedIdsAnswerTheSame404() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        String out = outcomes.outOrder(PLAIN, null, moderator, d1).id();
        long version = review.version(out);
        var before = outcomes.written(out);

        var answers = new ArrayList<HttpResponse<String>>();
        for (var caller : List.of(d2.session(), moderator, admin)) {
            answers.add(outcomes.delivered(caller, out, version));
            answers.add(outcomes.failed(caller, out, version, NOTE));
        }
        for (String path : List.of(UUID.randomUUID().toString(), "not-a-uuid")) {
            answers.add(outcomes.delivered(d1.session(), path, version));
            answers.add(outcomes.failed(d1.session(), path, version, NOTE));
        }
        for (var answer : answers) {
            assertError(answer, 404, "NOT_FOUND");
            assertOmits(answer, List.of(out));
        }
        assertThat(answers).extracting(DeliveryOutcomeSecurityIT::withoutRequestId)
                .containsOnly(withoutRequestId(answers.getFirst()));

        var detail404 = checkout.staffDetail(moderator, UUID.randomUUID());
        assertError(detail404, 404, "NOT_FOUND");
        for (String path : List.of(UUID.randomUUID().toString(), "not-a-uuid")) {
            for (var answer : List.of(outcomes.retry(moderator, path, 1, d2.id()), outcomes.returned(moderator, path, 1),
                    outcomes.staffFailed(moderator, path, 1, NOTE))) {
                assertError(answer, 404, "NOT_FOUND");
                assertThat(withoutRequestId(answer)).as("as the Ticket 34 detail 404")
                        .isEqualTo(withoutRequestId(detail404));
            }
        }

        var d3 = dispatch.deliveryPerson();
        String demotedOut = outcomes.outOrder(PLAIN, null, moderator, d3).id();
        var demotedBefore = outcomes.written(demotedOut);
        dispatch.changeRole(admin, d3.id(), "CUSTOMER");
        assertError(outcomes.delivered(d3.session(), demotedOut, review.version(demotedOut)), 401,
                "AUTHENTICATION_REQUIRED");
        assertError(outcomes.failed(d3.session(), demotedOut, review.version(demotedOut), NOTE), 401,
                "AUTHENTICATION_REQUIRED");
        assertThat(outcomes.written(demotedOut)).isEqualTo(demotedBefore);
        assertThat(outcomes.written(out)).isEqualTo(before);
        DeliveryOutcomeTestApi.outcomeItem(outcomes.failed(d1.session(), out, version, NOTE));  // positive control
    }

    // IT-41-05: exact bodies and the note rule, the limit, the media type, path forms
    @Test
    void bodiesAreExactNotesFollowTheRuleAndPathsAreCanonical() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        String out = outcomes.outOrder(PLAIN, null, moderator, d1).id();
        String failed = outcomes.failedOrder(PLAIN, null, moderator, d1).id();
        long ov = review.version(out);
        long fv = review.version(failed);
        var before = List.of(outcomes.written(out), outcomes.written(failed));

        var versionBodies = new ArrayList<Object>(List.of(Map.of(), Map.of("version", -1), Map.of("version", "1"),
                Map.of("version", 1.5), "{}", "[]", "null", "not json", "{\"version\":"));
        var withNote = new LinkedHashMap<String, Object>(versionBody(ov));
        withNote.put("note", NOTE);
        versionBodies.add(withNote);
        versionBodies.add(Map.of("version", ov, "status", "DELIVERED"));
        for (Object body : versionBodies) {
            assertError(outcomes.delivered(d1.session(), out, body), 400, "INVALID_REQUEST");
            assertError(outcomes.returned(moderator, failed, body), 400, "INVALID_REQUEST");
        }

        var noteBodies = new ArrayList<Object>();
        for (Object note : new Object[]{"", "   ", "\n", "x".repeat(501), "a\u0007b", "a\tb", "a\rb", 7, null,
                List.of("x")}) {
            noteBodies.add(failedBody(ov, note));
        }
        noteBodies.add("{\"version\":" + ov + ",\"note\":\"\\uD800 lone\"}");
        noteBodies.add(Map.of("version", ov));
        noteBodies.add(Map.of("note", NOTE));
        var extra = new LinkedHashMap<String, Object>(failedBody(ov, NOTE));
        extra.put("actor", d1.id().toString());
        noteBodies.add(extra);
        noteBodies.add(failedBody(-1, NOTE));
        noteBodies.add(Map.of("version", "1", "note", NOTE));
        for (Object body : noteBodies) {
            assertError(outcomes.failed(d1.session(), out, body), 400, "INVALID_REQUEST");
            assertError(outcomes.staffFailed(moderator, out, body), 400, "INVALID_REQUEST");
        }

        var retryBodies = new ArrayList<Object>(List.of(Map.of("version", fv),
                Map.of("deliveryPersonId", d2.id().toString()), DispatchTestApi.readyBody(fv, "not-a-uuid"),
                DispatchTestApi.readyBody(fv, d2.id().toString().replace("-", "")),
                DispatchTestApi.readyBody(fv, d2.id().toString().toUpperCase(java.util.Locale.ROOT)),
                DispatchTestApi.readyBody(-1, d2.id().toString())));
        var retryNote = new LinkedHashMap<String, Object>(DispatchTestApi.readyBody(fv, d2.id()));
        retryNote.put("note", NOTE);
        retryBodies.add(retryNote);
        var numeric = new HashMap<String, Object>();
        numeric.put("version", fv);
        numeric.put("deliveryPersonId", 7);
        retryBodies.add(numeric);
        for (Object body : retryBodies) {
            assertError(outcomes.retry(moderator, failed, body), 400, "INVALID_REQUEST");
        }

        String pad = "x".repeat(17_000);
        var paths = Map.of(DELIVERY_ORDERS + "/" + out + "/delivered", d1.session(),
                DELIVERY_ORDERS + "/" + out + "/failed", d1.session(), STAFF_ORDERS + "/" + failed + "/retry", moderator,
                STAFF_ORDERS + "/" + failed + "/returned", moderator, STAFF_ORDERS + "/" + out + "/failed", moderator);
        for (var entry : paths.entrySet()) {
            String path = entry.getKey();
            var actor = entry.getValue();
            assertError(api.send("POST", path, actor, "{\"version\":1,\"note\":\"" + pad + "\"}"), 400,
                    "INVALID_REQUEST");
            assertError(api.application().send("POST", path, Map.of("Authorization", "Bearer " + actor.token(),
                    "Content-Type", "text/plain"), "{\"version\":1}"), 415, "INVALID_REQUEST");
            int slash = path.lastIndexOf('/');
            String base = path.substring(0, slash);
            String command = path.substring(slash);
            assertThat(raw(path + "/", actor).statusCode()).as(path + "/").isEqualTo(403);
            for (String form : List.of(base + "%2F" + command.substring(1), base + "/../" + base.substring(
                    base.lastIndexOf('/') + 1) + command, path + "%00", path + "%2F")) {
                assertThat(raw(form, actor).statusCode()).as("path form").isEqualTo(400);
            }
        }
        assertThat(List.of(outcomes.written(out), outcomes.written(failed))).as("nothing stored").isEqualTo(before);

        // A 500-unit note (BMP and an astral character count as UTF-16 units) is accepted: positive control.
        String longest = "\uD83D\uDCE6" + "n".repeat(498);
        assertThat(DeliveryOutcomeTestApi.outcomeItem(outcomes.failed(d1.session(), out, ov, longest)))
                .containsEntry("status", FAILED);
        assertThat(outcomes.statusNotes(out)).containsExactly(longest);
        StaffOrderIT.detail(outcomes.returned(moderator, failed, fv));
    }

    // IT-41-05: markup is stored and shown literally to staff and the assignee only
    @Test
    void markupInANoteIsStoredAndShownLiterally() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var order = outcomes.outOrder(PLAIN, null, moderator, d1);
        outcomes.markFailed(d1, order.id(), MARKUP);
        assertThat(outcomes.statusNotes(order.id())).containsExactly(MARKUP);
        assertThat(items(review.detail(moderator, order.id()), "history")).last()
                .satisfies(entry -> assertThat(entry).containsEntry("note", MARKUP));
        outcomes.retried(moderator, order.id(), d1);
        assertThat(object(dispatch.item(d1.session(), OUT, order.id()).get("previousAttempt")))
                .containsEntry("note", MARKUP);
        assertOmits(review.customerView(order), List.of(MARKUP, "onerror"));
    }

    // IT-41-05: logs
    @Test
    void logsHoldNoNoteRecipientContentsTrackingNumberOrToken(CapturedOutput output) throws Exception {
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        var customer = notifications.customer(true);
        var order = outcomes.outOrder(PLAIN, customer.actor(), moderator, d1);
        var staff = review.detail(moderator, order.id());
        String note = "Synthetic log probe note 4471";
        var secrets = new ArrayList<String>(List.of(order.tracking(), customer.mobile(), customer.email(), note,
                d1.session().token(), d2.session().token(), moderator.token()));
        object(staff.get("delivery")).values().forEach(value -> secrets.add((String) value));
        items(staff, "lines").forEach(line -> secrets.add((String) line.get("name")));

        assertError(outcomes.failed(d2.session(), order.id(), review.version(order.id()), note), 404, "NOT_FOUND");
        assertError(outcomes.failed(d1.session(), order.id(), failedBody(review.version(order.id()),
                note + "\u0007")), 400, "INVALID_REQUEST");
        assertError(outcomes.staffFailed(moderator, order.id(), review.version(order.id()), note), 409,
                "STALE_UPDATE");
        outcomes.markFailed(d1, order.id(), note);
        assertError(outcomes.failed(d1.session(), order.id(), review.version(order.id()), note), 409,
                "STALE_UPDATE");
        outcomes.retried(moderator, order.id(), d2);
        dispatch.deliveryItems(d2.session(), OUT);
        review.detail(moderator, order.id());
        DeliveryOutcomeTestApi.outcomeItem(outcomes.delivered(d2.session(), order.id(), review.version(order.id())));
        notifications.drain();

        assertThat(output.getAll()).contains("\"message\":\"HTTP response status=");
        ApiAssertions.assertOmits("captured output", output.getAll(), secrets);
    }

    /** Every new route for {@code actor}: staff ones answer {@code staff*}, delivery ones {@code delivery*}. */
    private void assertEveryRoute(CatalogTestApi.Actor actor, String out, String failed, DispatchTestApi.Person d2,
                                  int staffStatus, String staffCode, int deliveryStatus, String deliveryCode)
            throws Exception {
        assertStaffRoutes(actor, out, failed, d2, staffStatus, staffCode);
        assertError(outcomes.delivered(actor, out, review.version(out)), deliveryStatus, deliveryCode);
        assertError(outcomes.failed(actor, out, review.version(out), NOTE), deliveryStatus, deliveryCode);
    }

    private void assertStaffRoutes(CatalogTestApi.Actor actor, String out, String failed, DispatchTestApi.Person d2,
                                   int status, String code) throws Exception {
        assertError(outcomes.retry(actor, failed, review.version(failed), d2.id()), status, code);
        assertError(outcomes.returned(actor, failed, review.version(failed)), status, code);
        assertError(outcomes.staffFailed(actor, out, review.version(out), NOTE), status, code);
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
                    HttpRequest.BodyPublishers.ofByteArray("{\"version\":1}".getBytes(StandardCharsets.UTF_8)));
            request.header("Authorization", "Bearer " + actor.token());
            request.header("Content-Type", "application/json");
            return client.send(request.build(), HttpResponse.BodyHandlers.ofString());
        }
    }
}
