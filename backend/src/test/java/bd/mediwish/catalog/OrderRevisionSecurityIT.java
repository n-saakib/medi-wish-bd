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

import static bd.mediwish.catalog.CheckoutApi.ACCOUNT_ORDERS;
import static bd.mediwish.catalog.CheckoutApi.STAFF_ORDERS;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.DELIVERED;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.DispatchTestApi.OUT;
import static bd.mediwish.catalog.OrderRevisionTestApi.body;
import static bd.mediwish.catalog.OrderRevisionTestApi.change;
import static bd.mediwish.catalog.OrderRevisionTestApi.route;
import static bd.mediwish.catalog.OrderRevisionTestApi.staffDetail;
import static bd.mediwish.catalog.OrderRevisionTestApi.syntheticAgreementNote;
import static bd.mediwish.catalog.OrderRevisionTestApi.to;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 39 IT-39-05 (AC6, K4, K10, K14, A8): the single owner of the revision denied-path matrix on real PostgreSQL.
 * No credentials is {@code 401} even with a bad body; a signed-out or demoted staff session is {@code 401}; Customers
 * and DeliveryPeople are {@code 403}; an unknown and a malformed id answer the identical {@code 404}; the body is exact
 * (every extra key, type fault, bound and note-rule fault is {@code 400}, and the body is parsed before the Order is
 * read, so a bad body on a dispatched Order is still {@code 400}); the size limit, the media type and the path forms
 * behave as Tickets 38 and 40; customers and guests have no revision route; markup in a note is literal and
 * staff-only; the logs hold no note, actor, recipient, contents, Tracking Number or token. Every refusal writes
 * nothing and is paired with an accepted command (positive control).
 */
@Tag("integration")
@Tag("security")
@DisplayName("IT-39-05 order revision security (@cross-03-39, @cross-08-39)")
@ExtendWith(OutputCaptureExtension.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class OrderRevisionSecurityIT {
    private static final String MARKUP = "<img src=x onerror=alert(1)> & \"quoted\"";

    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private CancellationTestApi cancels;
    private OrderRevisionTestApi revisions;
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
        revisions = new OrderRevisionTestApi(cancels);
        moderator = api.actor("MODERATOR");
        admin = checkout.admin();
    }

    @AfterAll
    void close() throws Exception {
        if (api != null) api.close();
    }

    @BeforeEach
    void reset() { ControlledNotificationProviders.reset(); }

    @AfterEach
    void drain() throws Exception { notifications.drain(); }

    // IT-39-05: 401 without credentials even with a bad body; 403 by role (@cross-03-39)
    @Test
    @DisplayName("IT-39-05 anonymous and signed-out callers get 401, Customers and DeliveryPeople 403, writes nothing")
    void routeLevelRefusalsWriteNothing() throws Exception {
        var p = revisions.revisionProducts();
        var k = dispatch.person("CUSTOMER");
        var order = revisions.threePackOrder(p, k.session());
        String id = order.id();
        int pack = revisions.lineOf(id, p.pack());
        var d1 = dispatch.deliveryPerson();
        var assigned = revisions.threePackOrder(p, null);
        revisions.ready(moderator, assigned, d1, false);
        var before = List.of(revisions.written(id), revisions.written(assigned.id()));
        long version = review.version(id);
        var valid = body(version, List.of(change(pack, 2)), syntheticAgreementNote());

        var signedOut = dispatch.person("MODERATOR");
        assertThat(api.database().update("UPDATE user_sessions SET revoked_at = now(), revoked_reason = 'logout' "
                + "WHERE user_id = ? AND revoked_at IS NULL", signedOut.id())).isPositive();
        for (var caller : new CatalogTestApi.Actor[]{null, signedOut.session()}) {
            assertError(revisions.revise(caller, id, valid), 401, "AUTHENTICATION_REQUIRED");
            assertError(revisions.revise(caller, id, "not json"), 401, "AUTHENTICATION_REQUIRED");
            assertError(revisions.revise(caller, id, Map.of("x", true)), 401, "AUTHENTICATION_REQUIRED");
            assertError(revisions.revise(caller, UUID.randomUUID(), valid), 401, "AUTHENTICATION_REQUIRED");
        }
        for (var caller : List.of(k.session(), dispatch.deliveryPerson().session(), api.actor("CUSTOMER"))) {
            assertError(revisions.revise(caller, id, valid), 403, "ACCESS_DENIED");
            assertError(revisions.revise(caller, id, "not json"), 403, "ACCESS_DENIED");
        }
        assertError(revisions.revise(d1.session(), assigned.id(), body(review.version(assigned.id()),  // the assignee
                List.of(change(revisions.lineOf(assigned.id(), p.pack()), 2)), syntheticAgreementNote())), 403,
                "ACCESS_DENIED");
        assertThat(List.of(revisions.written(id), revisions.written(assigned.id()))).isEqualTo(before);
        assertThat(review.version(id)).isEqualTo(version);

        revisions.revised(moderator, id, to(pack, 2));                                  // positive controls
        revisions.revised(admin, id, to(pack, 1));
    }

    // IT-39-05: identical 404s for an unknown and a malformed id; no other owner's data in them
    @Test
    @DisplayName("IT-39-05 an unknown and a malformed id answer the same 404 and name nothing")
    void unknownAndMalformedIdsAnswerTheSame404() throws Exception {
        var p = revisions.revisionProducts();
        var order = revisions.threePackOrder(p, api.actor("CUSTOMER"));
        var before = revisions.written(order.id());
        var valid = body(1, List.of(change(1, 0)), syntheticAgreementNote());
        var answers = new ArrayList<HttpResponse<String>>();
        for (var caller : List.of(moderator, admin)) {
            for (Object id : List.of(UUID.randomUUID(), "not-a-uuid")) answers.add(revisions.revise(caller, id, valid));
        }
        for (var answer : answers) {
            assertError(answer, 404, "NOT_FOUND");
            assertOmits(answer, List.of(order.id(), order.tracking()));
        }
        assertThat(answers).extracting(OrderRevisionSecurityIT::withoutRequestId)
                .containsOnly(withoutRequestId(answers.getFirst()));
        assertThat(revisions.written(order.id())).isEqualTo(before);
        revisions.revised(moderator, order.id(), to(revisions.lineOf(order.id(), p.pack()), 2));
    }

    // IT-39-05: customers and guests have no revision route (@cross-34-39)
    @Test
    @DisplayName("IT-39-05 customers and guests have no revision route")
    void customersAndGuestsHaveNoRevisionRoute() throws Exception {
        var p = revisions.revisionProducts();
        var k = api.actor("CUSTOMER");
        var account = revisions.threePackOrder(p, k);
        var guest = revisions.threePackOrder(p, null);
        var before = List.of(revisions.written(account.id()), revisions.written(guest.id()));
        var valid = body(review.version(account.id()), List.of(change(1, 0)), syntheticAgreementNote());

        for (String method : List.of("POST", "PUT", "PATCH")) {
            var answer = api.send(method, ACCOUNT_ORDERS + "/" + account.id() + "/revise", k, valid);
            assertThat(answer.statusCode()).as("customer " + method).isBetween(400, 405);
            var guestAnswer = api.application().send(method,
                    CancellationTestApi.GUEST_CANCEL.replace("/cancel", "/revise"),
                    new HashMap<>(CheckoutApi.trackingHeaders(checkout.csrf(), cancels.open(guest), true)),
                    CancellationTestApi.text(valid));
            assertThat(guestAnswer.statusCode()).as("guest " + method).isBetween(400, 405);
        }
        assertThat(List.of(revisions.written(account.id()), revisions.written(guest.id()))).isEqualTo(before);
        revisions.revised(moderator, account.id(), to(revisions.lineOf(account.id(), p.pack()), 2));
    }

    // IT-39-05: demotions revoke at once (@cross-08-39)
    @Test
    @DisplayName("IT-39-05 demoted Admins and Moderators lose the route at once")
    void demotedAdminsAndModeratorsLoseTheRouteAtOnce() throws Exception {
        var owner = api.actor("ADMIN");
        assertThat(api.database().update("INSERT INTO staff_bootstrap (id, super_admin_user_id, provisioned_at) "
                + "VALUES (1, ?, now())", owner.userId())).isOne();
        var p = revisions.revisionProducts();
        var order = revisions.threePackOrder(p, null);
        String id = order.id();
        int pack = revisions.lineOf(id, p.pack());
        var before = revisions.written(id);
        long version = review.version(id);
        var valid = body(version, List.of(change(pack, 2)), syntheticAgreementNote());

        var a2 = dispatch.person("ADMIN");
        dispatch.changeRole(owner, a2.id(), "CUSTOMER");
        assertError(revisions.revise(a2.session(), id, valid), 401, "AUTHENTICATION_REQUIRED");
        assertError(revisions.revise(dispatch.signIn(a2), id, valid), 403, "ACCESS_DENIED");

        var m2 = dispatch.person("MODERATOR");
        dispatch.changeRole(owner, m2.id(), "CUSTOMER");
        assertError(revisions.revise(m2.session(), id, valid), 401, "AUTHENTICATION_REQUIRED");
        assertError(revisions.revise(dispatch.signIn(m2), id, valid), 403, "ACCESS_DENIED");

        var m3 = dispatch.person("MODERATOR");
        dispatch.changeRole(owner, m3.id(), "ADMIN");                                   // a promotion is allowed
        assertError(revisions.revise(m3.session(), id, valid), 401, "AUTHENTICATION_REQUIRED");
        assertThat(revisions.written(id)).isEqualTo(before);
        assertThat(revisions.revise(dispatch.signIn(m3), id, valid).statusCode()).isEqualTo(200);

        // A Moderator who revised, then is demoted: the committed revision, version and notice stay.
        var kept = revisions.threePackOrder(p, null);
        var m4 = dispatch.person("MODERATOR");
        revisions.revised(m4.session(), kept.id(), to(revisions.lineOf(kept.id(), p.pack()), 2));
        var committed = revisions.written(kept.id());
        long committedVersion = review.version(kept.id());
        long notices = revisions.revisionEvents(kept.id());
        dispatch.changeRole(owner, m4.id(), "CUSTOMER");
        assertThat(revisions.written(kept.id())).isEqualTo(committed);
        assertThat(review.version(kept.id())).isEqualTo(committedVersion);
        assertThat(revisions.revisionEvents(kept.id())).isEqualTo(notices).isOne();
        assertThat(items(revisions.staffView(admin, kept.id()), "revisions")).singleElement()
                .satisfies(entry -> assertThat(entry).containsEntry("actor", m4.username()));
    }

    // IT-39-05: exact body; the body is parsed before the Order is read
    @Test
    @DisplayName("IT-39-05 every extra key, type fault and bound is a 400 before the Order is read")
    void theBodyIsExactAndParsedBeforeTheOrder() throws Exception {
        var p = revisions.revisionProducts();
        var order = revisions.threePackOrder(p, api.actor("CUSTOMER"));
        String id = order.id();
        int pack = revisions.lineOf(id, p.pack());
        long v = review.version(id);
        String note = syntheticAgreementNote();
        var one = List.of(change(pack, 2));
        var bad = new ArrayList<Object>();
        bad.add(Map.of("version", v, "changes", one));                                  // note missing
        bad.add(Map.of("version", v, "note", note));                                    // changes missing
        bad.add(Map.of("changes", one, "note", note));                                  // version missing
        bad.add(Map.of());
        bad.add("[]");
        bad.add("null");
        bad.add("not json");
        bad.add("{");
        for (String extra : List.of("reason", "reasonCode", "items", "unitPrice", "saleUnit", "discount", "deliveryFee",
                "total", "status", "actor", "orderId", "revision", "productId")) {
            var withExtra = new LinkedHashMap<String, Object>(body(v, one, note));
            withExtra.put(extra, "x");
            bad.add(withExtra);
        }
        bad.add(body("1", one, note));                                                  // version typed
        bad.add(body(1.5, one, note));
        bad.add(body(-1, one, note));
        bad.add(body(null, one, note));
        bad.add(body(v, "x", note));                                                    // changes typed
        bad.add(body(v, null, note));
        bad.add(body(v, Map.of("line", pack, "quantity", 2), note));
        bad.add(body(v, List.of(), note));                                              // none
        bad.add(body(v, List.of("x"), note));
        bad.add(body(v, List.of(Map.of("line", pack)), note));                         // change missing a key
        bad.add(body(v, List.of(Map.of("quantity", 2)), note));
        var changeExtra = change(pack, 2);
        changeExtra.put("unitPrice", "1.00");
        bad.add(body(v, List.of(changeExtra), note));
        var changeProduct = change(pack, 2);
        changeProduct.put("productId", p.flagged());
        bad.add(body(v, List.of(changeProduct), note));
        for (Object line : new Object[]{0, -1, 51, 1.5, "1", null, List.of(1)}) {
            bad.add(body(v, List.of(change(line, 0)), note));
        }
        for (Object quantity : new Object[]{-1, 99, 100, 2.5, "2", null, true, List.of(2)}) {
            bad.add(body(v, List.of(change(pack, quantity)), note));
        }
        var repeated = new ArrayList<Map<String, Object>>();
        for (int i = 0; i < 51; i++) repeated.add(change(pack, 0));
        bad.add(body(v, repeated, note));                                               // 51 changes
        bad.add(body(v, List.of(change(pack, 2), change(pack, 1)), note));              // a repeated line
        for (Object value : new Object[]{"", "   ", "\n", " \n ", "x".repeat(501), "a\u0007b", "a\tb", "a\rb",
                "a\u0000b", "a\u007fb", 7, true, null, List.of("x"), Map.of("a", "b")}) {
            bad.add(body(v, one, value));
        }
        bad.add("{\"version\":" + v + ",\"changes\":[{\"line\":" + pack + ",\"quantity\":2}],"
                + "\"note\":\"\\uD800 lone\"}");
        bad.add("{\"version\":" + v + ",\"changes\":[{\"line\":" + pack + ",\"quantity\":2}],\"note\":\"x\","
                + "\"note\":\"y\"}");                                                   // a repeated key
        for (Object candidate : bad) revisions.refused(moderator, id, candidate, 400, "INVALID_REQUEST");

        // Parsed before the Order is read: a bad body on a dispatched Order is 400, the same valid body is 409.
        var d1 = dispatch.deliveryPerson();
        var out = revisions.threePackIn(OUT, p, api.actor("CUSTOMER"), moderator, d1);
        var delivered = revisions.threePackIn(DELIVERED, p, api.actor("CUSTOMER"), moderator, d1);
        for (var dispatched : List.of(out, delivered)) {
            long dv = review.version(dispatched.id());
            var reduction = List.of(change(revisions.lineOf(dispatched.id(), p.pack()), 2));
            var withExtra = new LinkedHashMap<String, Object>(body(dv, reduction, note));
            withExtra.put("reason", "x");
            revisions.refused(moderator, dispatched.id(), withExtra, 400, "INVALID_REQUEST");
            revisions.refused(moderator, dispatched.id(), body(dv, reduction, note), 409, "STALE_UPDATE");
        }

        // A 500-unit note (an astral character counts as two UTF-16 units) and a note with a newline are accepted.
        String longest = "📦" + "r".repeat(498);
        var shown = staffDetail(revisions.revise(moderator, id, v, List.of(change(pack, 2)), longest));
        assertThat(items(shown, "revisions").getLast()).containsEntry("note", longest);
        var multiline = staffDetail(revisions.revise(moderator, id, v + 1, List.of(change(pack, 1)),
                "Line one\nLine two"));
        assertThat(items(multiline, "revisions").getLast()).containsEntry("note", "Line one\nLine two");
    }

    // IT-39-05: the size limit, the media type, the path forms
    @Test
    @DisplayName("IT-39-05 a body past 16 KiB is a 400, a non-JSON media type a 415, odd path forms 403 or 400")
    void theLimitTheMediaTypeAndThePathFormsBehaveAsTheOtherStaffCommands() throws Exception {
        var p = revisions.revisionProducts();
        var order = revisions.threePackOrder(p, null);
        String id = order.id();
        int pack = revisions.lineOf(id, p.pack());
        var before = revisions.written(id);
        long v = review.version(id);
        String valid = CancellationTestApi.text(body(v, List.of(change(pack, 2)), syntheticAgreementNote()));
        String pad = " ".repeat(17 * 1024);

        assertError(api.send("POST", route(id), moderator, valid + pad), 400, "INVALID_REQUEST");
        assertError(api.application().send("POST", route(id), Map.of("Authorization", "Bearer " + moderator.token(),
                "Content-Type", "text/plain"), valid), 415, "INVALID_REQUEST");
        assertThat(raw(route(id) + "/", moderator).statusCode()).as("trailing slash").isEqualTo(403);
        String base = STAFF_ORDERS + "/" + id;
        for (String form : List.of(STAFF_ORDERS + "%2F" + id + "/revise", base + "/../" + id + "/revise",
                route(id) + "%00", route(id) + "%2F")) {
            assertThat(raw(form, moderator).statusCode()).as("path form " + form.replace(id, "{id}")).isEqualTo(400);
        }
        assertThat(revisions.written(id)).isEqualTo(before);
        assertThat(api.send("POST", route(id), moderator, valid).statusCode()).isEqualTo(200);   // positive control
    }

    // IT-39-05: markup is literal and staff-only
    @Test
    @DisplayName("IT-39-05 markup in a note is stored and shown literally to staff only")
    void markupInANoteIsStoredAndShownLiterallyToStaffOnly() throws Exception {
        var p = revisions.revisionProducts();
        var k = api.actor("CUSTOMER");
        var order = revisions.threePackOrder(p, k);
        String id = order.id();
        int pack = revisions.lineOf(id, p.pack());
        var shown = staffDetail(revisions.revise(moderator, id, review.version(id), List.of(change(pack, 2)), MARKUP));
        assertThat(items(shown, "revisions").getLast()).containsEntry("note", MARKUP);
        assertThat(revisions.revisionRows(id).getFirst().note()).isEqualTo(MARKUP);
        assertOmits(checkout.detail(k, id), List.of(MARKUP, "onerror"));
        var guest = revisions.threePackOrder(p, null);
        staffDetail(revisions.revise(admin, guest.id(), review.version(guest.id()),
                List.of(change(revisions.lineOf(guest.id(), p.pack()), 2)), MARKUP));
        assertOmits(checkout.trackedOrder(cancels.open(guest)), List.of(MARKUP, "onerror"));
    }

    // IT-39-05: customer answers identical for refused and accepted revisions apart from the figures
    @Test
    @DisplayName("IT-39-05 no customer or guest read names the actor, the note, a request id or the revision list")
    void customerAndGuestReadsNameNoActorNoteRequestIdOrRevisionList() throws Exception {
        var p = revisions.revisionProducts();
        var k = api.actor("CUSTOMER");
        var account = revisions.threePackOrder(p, k);
        var guest = revisions.threePackOrder(p, null);
        String note = syntheticAgreementNote();
        for (var order : List.of(account, guest)) {
            var response = revisions.revise(moderator, order.id(), review.version(order.id()),
                    List.of(change(revisions.lineOf(order.id(), p.pack()), 2)), note);
            assertThat(response.statusCode()).isEqualTo(200);
            String requestId = response.headers().firstValue("X-Request-ID").orElseThrow();
            var reads = order == account ? List.of(checkout.detail(k, order.id()), checkout.history(k, ""))
                    : List.of(checkout.trackedOrder(cancels.open(order)));
            for (var read : reads) {
                assertThat(read.statusCode()).isEqualTo(200);
                assertOmits(read, List.of(note, requestId, moderator.username(), "revisions", "actor"));
            }
        }
    }

    // IT-39-05: logs (D19)
    @Test
    @DisplayName("IT-39-05 the logs hold no note, actor, recipient, contents, Tracking Number or token")
    void logsHoldNoNoteActorRecipientContentsTrackingNumberOrToken(CapturedOutput output) throws Exception {
        var p = revisions.revisionProducts();
        var customer = notifications.customer(true);
        var order = revisions.threePackOrder(p, customer.actor());
        String id = order.id();
        int pack = revisions.lineOf(id, p.pack());
        var guest = revisions.threePackOrder(p, null);
        String cookie = cancels.open(guest);
        String note = "Synthetic log probe note 5521";
        var staff = review.detail(moderator, id);
        var secrets = new ArrayList<String>(List.of(order.tracking(), guest.tracking(), guest.guestPassword(),
                customer.mobile(), customer.email(), note, cookie, moderator.token(), admin.token(),
                customer.actor().token(), api.database().single("SELECT id::text FROM users WHERE username = ?",
                        String.class, admin.username())));
        object(staff.get("delivery")).values().forEach(value -> secrets.add(String.valueOf(value)));
        items(staff, "lines").forEach(line -> secrets.add((String) line.get("name")));

        assertError(revisions.revise(moderator, id, body(review.version(id), List.of(change(pack, 2)),
                note + "\u0007")), 400, "INVALID_REQUEST");
        assertError(revisions.revise(moderator, id, body(review.version(id) + 1, List.of(change(pack, 2)), note)),
                409, "STALE_UPDATE");
        assertError(revisions.revise(null, id, "not json"), 401, "AUTHENTICATION_REQUIRED");
        assertError(revisions.revise(customer.actor(), id, body(1, List.of(change(pack, 2)), note)), 403,
                "ACCESS_DENIED");
        assertError(revisions.revise(moderator, UUID.randomUUID(), body(1, List.of(change(pack, 2)), note)), 404,
                "NOT_FOUND");
        staffDetail(revisions.revise(moderator, id, review.version(id), List.of(change(pack, 2)), note));
        staffDetail(revisions.revise(moderator, guest.id(), review.version(guest.id()),
                List.of(change(revisions.lineOf(guest.id(), p.pack()), 2)), note));
        review.detail(moderator, id);
        notifications.runOnce(NotificationTestApi.t0());
        notifications.drain();

        assertThat(output.getAll()).contains("\"message\":\"HTTP response status=");
        ApiAssertions.assertOmits("captured output", output.getAll(), secrets);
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
