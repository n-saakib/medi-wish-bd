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

import bd.mediwish.testsupport.ApiAssertions;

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

import static bd.mediwish.catalog.CancellationRequestTestApi.CUSTOMER_REQUEST;
import static bd.mediwish.catalog.CancellationRequestTestApi.NON_STAFF_FORBIDDEN_KEYS;
import static bd.mediwish.catalog.CancellationRequestTestApi.STORE_CAUSED;
import static bd.mediwish.catalog.CancellationRequestTestApi.noteBody;
import static bd.mediwish.catalog.CancellationRequestTestApi.notePath;
import static bd.mediwish.catalog.CancellationRequestTestApi.requestBody;
import static bd.mediwish.catalog.CancellationRequestTestApi.requestPath;
import static bd.mediwish.catalog.CancellationRequestTestApi.syntheticCoordinationNote;
import static bd.mediwish.catalog.CancellationRequestTestApi.syntheticRequestNote;
import static bd.mediwish.catalog.CheckoutApi.STAFF_ORDERS;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.DispatchTestApi.keys;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 43 IT-43-07 (K12, @cross-03-43, @cross-08-43): the single owner of the cancellation-request denied-path
 * matrix on real PostgreSQL, for both {@code POST /api/staff/orders/{orderId}/cancellation-request} and
 * {@code .../cancellation-request/notes}. No credentials or a signed-out token is {@code 401} even with a bad body;
 * Customers, guests (no Bearer) and DeliveryPeople, including the assignee, are {@code 401} or {@code 403}; an
 * unknown and a malformed id answer the identical {@code 404}; a demoted staff session is {@code 401} and its new
 * Customer session {@code 403}, and a committed request outlives its recorder's demotion; the body is exact and parsed
 * before the Order is read; the size limit, the media type and the path forms behave as Tickets 38 to 42; markup in a
 * note is literal and staff-only; no customer, guest or delivery answer names the request, reason, note, actor or
 * request id; the logs hold no note, contact, recipient, Tracking Number, line name or token. Every refusal writes
 * nothing and is paired with an accepted command (positive control). No "disabled account" row: release 1 has no
 * disabled state (only {@code CLOSURE_REQUESTED}, which keeps its sessions), so a revoked session stands for it.
 */
@Tag("integration")
@Tag("security")
@DisplayName("IT-43-07 cancellation request security (@cross-03-43, @cross-08-43)")
@ExtendWith(OutputCaptureExtension.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class CancellationRequestSecurityIT {
    private static final String MARKUP = "<img src=x onerror=alert(1)> & \"quoted\"";

    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private DeliveryOutcomeTestApi outcomes;
    private CancellationTestApi cancels;
    private CancellationRequestTestApi requests;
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
        cancels = new CancellationTestApi(outcomes);
        requests = new CancellationRequestTestApi(cancels);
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

    // IT-43-07: 401 without credentials even with a bad body; 403 by role; nothing stored (@cross-03-43, @cross-08-43)
    @Test
    @DisplayName("IT-43-07 anonymous, signed-out and guest callers get 401, Customers and DeliveryPeople 403, nothing stored")
    void routeLevelRefusalsWriteNothing() throws Exception {
        var k = api.actor("CUSTOMER");
        var d1 = dispatch.deliveryPerson();
        var d2 = dispatch.deliveryPerson();
        var open = requests.outOrder(k, moderator, d1);                                 // no request yet
        var requested = requests.outOrder(null, moderator, d1);
        requests.requestedOrder(admin, requested, STORE_CAUSED);                        // a request to add notes to
        String cookie = cancels.open(requested);
        var tables = requests.requestTables();
        var before = List.of(requests.written(open.id()), requests.written(requested.id()));
        long openVersion = review.version(open.id());
        long requestedVersion = review.version(requested.id());
        var validRequest = requestBody(openVersion, CUSTOMER_REQUEST, syntheticRequestNote());
        var validNote = noteBody(requestedVersion, syntheticCoordinationNote());

        var signedOut = dispatch.person("MODERATOR");
        assertThat(api.database().update("UPDATE user_sessions SET revoked_at = now(), revoked_reason = 'logout' "
                + "WHERE user_id = ? AND revoked_at IS NULL", signedOut.id())).isPositive();
        for (var caller : new CatalogTestApi.Actor[]{null, signedOut.session()}) {
            for (Object body : new Object[]{validRequest, "not json", Map.of("x", true), "{"}) {
                assertError(requests.request(caller, open.id(), body), 401, "AUTHENTICATION_REQUIRED");
                assertError(requests.request(caller, UUID.randomUUID(), body), 401, "AUTHENTICATION_REQUIRED");
                assertError(requests.request(caller, "not-a-uuid", body), 401, "AUTHENTICATION_REQUIRED");
            }
            for (Object body : new Object[]{validNote, "not json", Map.of("x", true), "{"}) {
                assertError(requests.note(caller, requested.id(), body), 401, "AUTHENTICATION_REQUIRED");
                assertError(requests.note(caller, UUID.randomUUID(), body), 401, "AUTHENTICATION_REQUIRED");
            }
        }
        // A guest's access cookie is no credential for a staff route.
        var guestHeaders = new HashMap<>(CheckoutApi.trackingHeaders(checkout.csrf(), cookie, true));
        assertError(api.application().send("POST", notePath(requested.id()), guestHeaders,
                CancellationTestApi.text(validNote)), 401, "AUTHENTICATION_REQUIRED");
        assertError(api.application().send("POST", requestPath(requested.id()), guestHeaders,
                CancellationTestApi.text(validRequest)), 401, "AUTHENTICATION_REQUIRED");

        for (var caller : List.of(k, api.actor("CUSTOMER"), d1.session(), d2.session())) {
            assertError(requests.request(caller, open.id(), validRequest), 403, "ACCESS_DENIED");
            assertError(requests.request(caller, open.id(), "not json"), 403, "ACCESS_DENIED");
            assertError(requests.request(caller, UUID.randomUUID(), validRequest), 403, "ACCESS_DENIED");
            assertError(requests.note(caller, requested.id(), validNote), 403, "ACCESS_DENIED");
            assertError(requests.note(caller, requested.id(), "not json"), 403, "ACCESS_DENIED");
            assertError(requests.note(caller, UUID.randomUUID(), validNote), 403, "ACCESS_DENIED");
        }
        assertThat(List.of(requests.written(open.id()), requests.written(requested.id()))).isEqualTo(before);
        assertThat(requests.requestTables()).isEqualTo(tables);
        assertThat(review.version(open.id())).isEqualTo(openVersion);
        assertThat(review.version(requested.id())).isEqualTo(requestedVersion);

        requests.requestedOrder(moderator, open, CUSTOMER_REQUEST);                     // positive controls
        requests.noted(admin, requested.id(), syntheticCoordinationNote());
    }

    // IT-43-07: the assignee cannot record Returned on a requested Out Order (staff-only, @cross-08-43)
    @Test
    @DisplayName("IT-43-07 Returned on a requested Out Order as the assignee is 403 and writes nothing")
    void theAssigneeCannotRecordReturnedOnARequestedOutOrder() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var out = requests.outOrder(api.actor("CUSTOMER"), moderator, d1);
        requests.requestedOrder(moderator, out, CUSTOMER_REQUEST);
        long version = review.version(out.id());
        var before = requests.written(out.id());
        assertError(outcomes.returned(d1.session(), out.id(), version), 403, "ACCESS_DENIED");
        assertThat(requests.written(out.id())).isEqualTo(before);
        assertThat(review.version(out.id())).isEqualTo(version);
        assertThat(requests.status(out.id())).isEqualTo("OUT_FOR_DELIVERY");
        assertThat(outcomes.delivered(d1.session(), out.id(), version).statusCode())    // positive control
                .isEqualTo(200);
    }

    // IT-43-07: identical 404s for an unknown and a malformed id; no other owner's data in them
    @Test
    @DisplayName("IT-43-07 an unknown and a malformed id answer the same 404 on both routes and name nothing")
    void unknownAndMalformedIdsAnswerTheSame404() throws Exception {
        var out = requests.outOrder(api.actor("CUSTOMER"), moderator, dispatch.deliveryPerson());
        var before = requests.written(out.id());
        var tables = requests.requestTables();
        var answers = new ArrayList<HttpResponse<String>>();
        for (var caller : List.of(moderator, admin)) {
            for (Object id : List.of(UUID.randomUUID(), "not-a-uuid")) {
                answers.add(requests.request(caller, id, requestBody(1, CUSTOMER_REQUEST, syntheticRequestNote())));
                answers.add(requests.note(caller, id, noteBody(1, syntheticCoordinationNote())));
            }
        }
        for (var answer : answers) {
            assertError(answer, 404, "NOT_FOUND");
            assertOmits(answer, List.of(out.id(), out.tracking()));
        }
        assertThat(answers).extracting(CancellationRequestSecurityIT::withoutRequestId)
                .containsOnly(withoutRequestId(answers.getFirst()));
        var detail404 = checkout.staffDetail(moderator, UUID.randomUUID());
        assertError(detail404, 404, "NOT_FOUND");
        assertThat(withoutRequestId(answers.getFirst())).as("as the Ticket 34 detail 404")
                .isEqualTo(withoutRequestId(detail404));
        assertThat(requests.written(out.id())).isEqualTo(before);
        assertThat(requests.requestTables()).isEqualTo(tables);
        requests.requestedOrder(moderator, out, STORE_CAUSED);                          // positive control
    }

    // IT-43-07: demotions revoke at once; a committed request outlives its recorder's demotion (@cross-08-43)
    @Test
    @DisplayName("IT-43-07 demoted Admins and Moderators lose both routes at once; a committed request stays")
    void demotedAdminsAndModeratorsLoseTheRoutesAtOnce() throws Exception {
        var owner = api.actor("ADMIN");
        assertThat(api.database().update("INSERT INTO staff_bootstrap (id, super_admin_user_id, provisioned_at) "
                + "VALUES (1, ?, now())", owner.userId())).isOne();
        var d1 = dispatch.deliveryPerson();
        var order = requests.outOrder(null, moderator, d1);
        String id = order.id();
        var before = requests.written(id);
        long version = review.version(id);
        var validRequest = requestBody(version, STORE_CAUSED, syntheticRequestNote());
        var validNote = noteBody(version, syntheticCoordinationNote());

        var a2 = dispatch.person("ADMIN");
        dispatch.changeRole(owner, a2.id(), "CUSTOMER");
        assertError(requests.request(a2.session(), id, validRequest), 401, "AUTHENTICATION_REQUIRED");
        assertError(requests.note(a2.session(), id, validNote), 401, "AUTHENTICATION_REQUIRED");
        var a2Now = dispatch.signIn(a2);
        assertError(requests.request(a2Now, id, validRequest), 403, "ACCESS_DENIED");
        assertError(requests.note(a2Now, id, validNote), 403, "ACCESS_DENIED");

        var m2 = dispatch.person("MODERATOR");
        dispatch.changeRole(owner, m2.id(), "CUSTOMER");
        assertError(requests.request(m2.session(), id, validRequest), 401, "AUTHENTICATION_REQUIRED");
        assertError(requests.note(m2.session(), id, validNote), 401, "AUTHENTICATION_REQUIRED");
        var m2Now = dispatch.signIn(m2);
        assertError(requests.request(m2Now, id, validRequest), 403, "ACCESS_DENIED");
        assertError(requests.note(m2Now, id, validNote), 403, "ACCESS_DENIED");

        var m3 = dispatch.person("MODERATOR");
        dispatch.changeRole(owner, m3.id(), "ADMIN");                                   // a promotion is allowed
        assertError(requests.request(m3.session(), id, validRequest), 401, "AUTHENTICATION_REQUIRED");
        assertThat(requests.written(id)).isEqualTo(before);
        assertThat(review.version(id)).isEqualTo(version);
        assertThat(requests.request(dispatch.signIn(m3), id, validRequest).statusCode()).isEqualTo(200);

        // A Moderator who recorded a request, then is demoted: the committed request, version and rows stay.
        var kept = requests.outOrder(api.actor("CUSTOMER"), moderator, d1);
        var m4 = dispatch.person("MODERATOR");
        requests.requestedOrder(m4.session(), kept, CUSTOMER_REQUEST);
        requests.noted(m4.session(), kept.id(), syntheticCoordinationNote());
        var committed = requests.written(kept.id());
        long committedVersion = review.version(kept.id());
        var outbox = requests.outbox(kept.id());
        dispatch.changeRole(owner, m4.id(), "CUSTOMER");
        assertThat(requests.written(kept.id())).isEqualTo(committed);
        assertThat(review.version(kept.id())).isEqualTo(committedVersion);
        assertThat(requests.outbox(kept.id())).isEqualTo(outbox);
        assertThat(requests.cancelRequestRows(kept.id()).request()).isNotNull();
        var shown = requests.cancellationRequest(requests.staffView(admin, kept.id()));
        assertThat(shown).containsEntry("actor", m4.username());
        assertThat(items(shown, "notes")).singleElement()
                .satisfies(entry -> assertThat(entry).containsEntry("actor", m4.username()));
    }

    // IT-43-07: exact bodies on both routes; the body is parsed before the Order is read
    @Test
    @DisplayName("IT-43-07 every extra key, type fault and note rule fault is a 400, before the Order is read")
    void theBodiesAreExactAndParsedBeforeTheOrder() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var open = requests.outOrder(api.actor("CUSTOMER"), moderator, d1);
        var requested = requests.outOrder(api.actor("CUSTOMER"), moderator, d1);
        requests.requestedOrder(moderator, requested, STORE_CAUSED);
        String openId = open.id();
        String requestedId = requested.id();
        long ov = review.version(openId);
        long rv = review.version(requestedId);
        String note = syntheticRequestNote();

        var badRequests = new ArrayList<Object>();
        badRequests.add(Map.of("version", ov, "reason", CUSTOMER_REQUEST));             // note missing
        badRequests.add(Map.of("version", ov, "note", note));                           // reason missing
        badRequests.add(Map.of("reason", CUSTOMER_REQUEST, "note", note));              // version missing
        badRequests.add(Map.of());
        badRequests.add("[]");
        badRequests.add("null");
        badRequests.add("not json");
        badRequests.add("{");
        for (String extra : List.of("status", "actor", "orderId", "outcome", "notes", "revision", "requestId", "at",
                "cancellationRequest", "refund", "deliveryPerson", "total")) {
            var withExtra = new LinkedHashMap<String, Object>(requestBody(ov, CUSTOMER_REQUEST, note));
            withExtra.put(extra, "x");
            badRequests.add(withExtra);
        }
        for (Object version : new Object[]{"1", 1.5, -1, null, true, List.of(1)}) {
            badRequests.add(requestBody(version, CUSTOMER_REQUEST, note));
        }
        for (Object reason : new Object[]{"", " ", "customer_request", "OTHER", " CUSTOMER_REQUEST", "STORE_CAUSED ",
                null, 7, true, List.of(CUSTOMER_REQUEST), Map.of("a", "b")}) {
            badRequests.add(requestBody(ov, reason, note));
        }
        for (Object value : noteFaults()) badRequests.add(requestBody(ov, CUSTOMER_REQUEST, value));
        badRequests.add("{\"version\":" + ov + ",\"reason\":\"" + CUSTOMER_REQUEST + "\",\"note\":\"\\uD800 lone\"}");
        for (Object candidate : badRequests) requests.refusedRequest(moderator, openId, candidate, 400, "INVALID_REQUEST");

        var badNotes = new ArrayList<Object>();
        badNotes.add(Map.of("version", rv));                                            // note missing
        badNotes.add(Map.of("note", note));                                             // version missing
        badNotes.add(Map.of());
        badNotes.add("[]");
        badNotes.add("null");
        badNotes.add("not json");
        badNotes.add("{");
        for (String extra : List.of("reason", "status", "actor", "orderId", "outcome", "notes", "requestId", "at")) {
            var withExtra = new LinkedHashMap<String, Object>(noteBody(rv, note));
            withExtra.put(extra, "x");
            badNotes.add(withExtra);
        }
        for (Object version : new Object[]{"1", 1.5, -1, null, true, List.of(1)}) badNotes.add(noteBody(version, note));
        for (Object value : noteFaults()) badNotes.add(noteBody(rv, value));
        badNotes.add("{\"version\":" + rv + ",\"note\":\"\\uD800 lone\"}");
        for (Object candidate : badNotes) requests.refusedNote(moderator, requestedId, candidate, 400, "INVALID_REQUEST");

        // Parsed before the Order is read: a bad body on an unknown id, an Order without a request and a Delivered
        // Order is 400; the same valid body is 404 or 409 (one cause each).
        var extraRequest = new LinkedHashMap<String, Object>(requestBody(ov, CUSTOMER_REQUEST, note));
        extraRequest.put("status", "x");
        var extraNote = new LinkedHashMap<String, Object>(noteBody(ov, note));
        extraNote.put("status", "x");
        assertError(requests.request(moderator, UUID.randomUUID(), extraRequest), 400, "INVALID_REQUEST");
        assertError(requests.note(moderator, UUID.randomUUID(), extraNote), 400, "INVALID_REQUEST");
        assertError(requests.request(moderator, "not-a-uuid", extraRequest), 404, "NOT_FOUND");   // id before shape
        assertError(requests.request(moderator, "not-a-uuid", "not json"), 400, "INVALID_REQUEST");
        assertError(requests.request(moderator, UUID.randomUUID(), requestBody(1, CUSTOMER_REQUEST, note)), 404,
                "NOT_FOUND");
        requests.refusedNote(moderator, openId, extraNote, 400, "INVALID_REQUEST");
        requests.refusedNote(moderator, openId, noteBody(ov, note), 409, "STALE_UPDATE");        // no request yet

        var delivered = requests.outOrder(api.actor("CUSTOMER"), moderator, d1);
        long dv = review.version(delivered.id());
        assertThat(outcomes.delivered(d1.session(), delivered.id(), dv).statusCode()).isEqualTo(200);
        long after = review.version(delivered.id());
        requests.refusedRequest(moderator, delivered.id(), extraRequest, 400, "INVALID_REQUEST");
        requests.refusedRequest(moderator, delivered.id(), requestBody(after, CUSTOMER_REQUEST, note), 409,
                "STALE_UPDATE");
        requests.refusedNote(moderator, delivered.id(), noteBody(after, note), 409, "STALE_UPDATE");

        // A second request on a requested Order, and a stale version, are 409 (nothing stored).
        requests.refusedRequest(moderator, requestedId, requestBody(rv, CUSTOMER_REQUEST, note), 409, "STALE_UPDATE");
        requests.refusedNote(moderator, requestedId, noteBody(rv + 5, note), 409, "STALE_UPDATE");

        // A 500-unit note (an astral character counts as two UTF-16 units) and a note with a newline are accepted.
        String longest = "📦" + "r".repeat(498);
        var shown = requests.requestedOrder(moderator, open, CUSTOMER_REQUEST, longest);
        assertThat(requests.cancellationRequest(requests.staffView(moderator, openId))).containsEntry("note", longest);
        assertThat(shown.version()).isEqualTo(ov + 1);
        var multiline = requests.noted(moderator, openId, "Line one\nLine two");
        assertThat(items(requests.cancellationRequest(multiline), "notes").getLast())
                .containsEntry("note", "Line one\nLine two");
        assertThat(requests.noted(admin, requestedId, "x".repeat(500))).isNotEmpty();   // 500 ASCII units
    }

    // IT-43-07: the size limit, the media type, the path forms, on both routes
    @Test
    @DisplayName("IT-43-07 a body past 16 KiB is a 400, a non-JSON media type a 415, odd path forms 403 or 400")
    void theLimitTheMediaTypeAndThePathFormsBehaveAsTheOtherStaffCommands() throws Exception {
        var order = requests.outOrder(null, moderator, dispatch.deliveryPerson());
        String id = order.id();
        var before = requests.written(id);
        var tables = requests.requestTables();
        long v = review.version(id);
        String request = CancellationTestApi.text(requestBody(v, CUSTOMER_REQUEST, syntheticRequestNote()));
        String pad = " ".repeat(17 * 1024);
        String base = STAFF_ORDERS + "/" + id;

        assertError(api.send("POST", requestPath(id), moderator, request + pad), 400, "INVALID_REQUEST");
        assertError(requests.raw(moderator, requestPath(id), "text/plain", request), 415, "INVALID_REQUEST");
        assertError(requests.raw(admin, requestPath(id), "application/x-www-form-urlencoded", request), 415,
                "INVALID_REQUEST");
        assertThat(raw(requestPath(id) + "/", moderator).statusCode()).as("trailing slash").isEqualTo(403);
        for (String form : List.of(STAFF_ORDERS + "%2F" + id + "/cancellation-request",
                base + "/../" + id + "/cancellation-request", requestPath(id) + "%00", requestPath(id) + "%2F")) {
            assertThat(raw(form, moderator).statusCode()).as("path form " + form.replace(id, "{id}")).isEqualTo(400);
        }
        assertThat(requests.written(id)).isEqualTo(before);
        assertThat(api.send("POST", requestPath(id), moderator, request).statusCode()).isEqualTo(200);   // control

        long nv = review.version(id);
        String note = CancellationTestApi.text(noteBody(nv, syntheticCoordinationNote()));
        var withRequest = requests.written(id);
        assertError(api.send("POST", notePath(id), moderator, note + pad), 400, "INVALID_REQUEST");
        assertError(requests.raw(moderator, notePath(id), "text/plain", note), 415, "INVALID_REQUEST");
        assertThat(raw(notePath(id) + "/", moderator).statusCode()).as("trailing slash").isEqualTo(403);
        for (String form : List.of(STAFF_ORDERS + "%2F" + id + "/cancellation-request/notes",
                base + "/../" + id + "/cancellation-request/notes", notePath(id) + "%00", notePath(id) + "%2F")) {
            assertThat(raw(form, moderator).statusCode()).as("path form " + form.replace(id, "{id}")).isEqualTo(400);
        }
        assertThat(requests.written(id)).isEqualTo(withRequest);
        assertThat(api.send("POST", notePath(id), moderator, note).statusCode()).isEqualTo(200);        // control
        assertThat(requests.requestTables()).hasSize(tables.size() + 2);
    }

    // IT-43-07: markup is literal and staff-only
    @Test
    @DisplayName("IT-43-07 markup in a request or note is stored and shown literally to staff only")
    void markupIsStoredAndShownLiterallyToStaffOnly() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = api.actor("CUSTOMER");
        var account = requests.outOrder(k, moderator, d1);
        var guest = requests.outOrder(null, moderator, d1);
        requests.requestedOrder(moderator, account, CUSTOMER_REQUEST, MARKUP);
        var shown = requests.noted(admin, account.id(), MARKUP + " again");
        assertThat(requests.cancellationRequest(shown)).containsEntry("note", MARKUP);
        assertThat(items(requests.cancellationRequest(shown), "notes").getFirst())
                .containsEntry("note", MARKUP + " again");
        assertThat(requests.cancelRequestRows(account.id()).request().note()).isEqualTo(MARKUP);
        assertThat(requests.noteRows(account.id()).getFirst().note()).isEqualTo(MARKUP + " again");
        requests.requestedOrder(admin, guest, STORE_CAUSED, MARKUP);

        var secrets = List.of(MARKUP, "onerror", "alert(1)");
        assertOmits(checkout.detail(k, account.id()), secrets);
        assertOmits(checkout.history(k, ""), secrets);
        assertOmits(checkout.trackedOrder(cancels.open(guest)), secrets);
        assertOmits(dispatch.deliveryOrders(d1.session(), ""), secrets);
    }

    // IT-43-07: customer, guest and delivery answers name nothing of the request (D16)
    @Test
    @DisplayName("IT-43-07 no customer, guest or delivery answer names the request, reason, note, actor or request id")
    void customerGuestAndDeliveryReadsNameNothingOfTheRequest() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var k = api.actor("CUSTOMER");
        var account = requests.outOrder(k, moderator, d1);
        var guest = requests.outOrder(null, moderator, d1);
        String requestNote = syntheticRequestNote();
        String coordination = syntheticCoordinationNote();
        var strings = new ArrayList<String>();
        for (var order : List.of(account, guest)) {
            var response = requests.request(moderator, order.id(), review.version(order.id()), STORE_CAUSED,
                    requestNote);
            assertThat(response.statusCode()).isEqualTo(200);
            strings.add(response.headers().firstValue("X-Request-ID").orElseThrow());
            var noteResponse = requests.note(admin, order.id(), review.version(order.id()), coordination);
            assertThat(noteResponse.statusCode()).isEqualTo(200);
            strings.add(noteResponse.headers().firstValue("X-Request-ID").orElseThrow());
            assertThat(requests.optionShown(order)).as("the option while the request is open")
                    .isEqualTo(CancellationRequestTestApi.REQUESTED);
        }
        strings.addAll(List.of(requestNote, coordination, moderator.username(), admin.username(), "STORE_CAUSED"));
        readsNameNothing(k, account, guest, d1, strings);

        // After an outcome (the assignee records Delivered on both) the reads still name nothing of the request.
        for (var order : List.of(account, guest)) {
            var delivered = outcomes.delivered(d1.session(), order.id(), review.version(order.id()));
            assertThat(delivered.statusCode()).isEqualTo(200);
            assertOmits(delivered, strings);
            assertThat(keys(json(delivered))).doesNotContainAnyElementsOf(NON_STAFF_FORBIDDEN_KEYS);
        }
        readsNameNothing(k, account, guest, d1, strings);
    }

    private void readsNameNothing(CatalogTestApi.Actor k, ManualReviewTestApi.Placed account,
                                  ManualReviewTestApi.Placed guest, DispatchTestApi.Person d1, List<String> strings)
            throws Exception {
        var reads = List.of(checkout.detail(k, account.id()), checkout.history(k, ""),
                checkout.trackedOrder(cancels.open(guest)), dispatch.deliveryOrders(d1.session(), "?status=" + DispatchTestApi.READY),
                dispatch.deliveryOrders(d1.session(), "?status=" + DispatchTestApi.OUT));
        for (var read : reads) {
            assertThat(read.statusCode()).isEqualTo(200);
            assertOmits(read, strings);
            assertThat(keys(json(read))).doesNotContainAnyElementsOf(NON_STAFF_FORBIDDEN_KEYS);
        }
    }

    // IT-43-07: logs (D19)
    @Test
    @DisplayName("IT-43-07 the logs hold no note, reason text, recipient, contact, line name, Tracking Number or token")
    void logsHoldNoNoteRecipientContactTrackingNumberOrToken(CapturedOutput output) throws Exception {
        var customer = notifications.customer(true);
        var d1 = dispatch.deliveryPerson();
        var order = requests.outOrder(customer.actor(), moderator, d1);
        var guest = requests.outOrder(null, moderator, d1);
        String id = order.id();
        String cookie = cancels.open(guest);
        String probe = "Synthetic log probe request 5521";
        String coordination = "Synthetic log probe coordination 7743";
        var staff = json(checkout.staffDetail(moderator, id));
        var secrets = new ArrayList<String>(List.of(order.tracking(), guest.tracking(), guest.guestPassword(),
                customer.mobile(), customer.email(), probe, coordination, cookie, moderator.token(), admin.token(),
                customer.actor().token(), d1.session().token(), api.database().single(
                        "SELECT id::text FROM users WHERE username = ?", String.class, admin.username())));
        object(staff.get("delivery")).values().forEach(value -> secrets.add(String.valueOf(value)));
        items(staff, "lines").forEach(line -> secrets.add((String) line.get("name")));

        long version = review.version(id);
        assertError(requests.request(moderator, id, requestBody(version, CUSTOMER_REQUEST, probe + "\u0007")), 400,
                "INVALID_REQUEST");
        assertError(requests.request(moderator, id, requestBody(version + 1, CUSTOMER_REQUEST, probe)), 409,
                "STALE_UPDATE");
        assertError(requests.request(null, id, "not json"), 401, "AUTHENTICATION_REQUIRED");
        assertError(requests.request(customer.actor(), id, requestBody(1, CUSTOMER_REQUEST, probe)), 403,
                "ACCESS_DENIED");
        assertError(requests.request(moderator, UUID.randomUUID(), requestBody(1, CUSTOMER_REQUEST, probe)), 404,
                "NOT_FOUND");
        assertError(requests.note(moderator, id, noteBody(version, coordination)), 409, "STALE_UPDATE");
        assertThat(requests.request(moderator, id, version, CUSTOMER_REQUEST, probe).statusCode()).isEqualTo(200);
        assertThat(requests.note(admin, id, review.version(id), coordination).statusCode()).isEqualTo(200);
        requests.requestedOrder(admin, guest, STORE_CAUSED, probe);
        requests.noted(moderator, guest.id(), coordination);
        assertThat(outcomes.returned(moderator, id, review.version(id)).statusCode()).isEqualTo(200);
        checkout.staffDetail(moderator, id);
        notifications.runOnce(NotificationTestApi.t0());
        notifications.drain();

        assertThat(output.getAll()).contains("\"message\":\"HTTP response status=");
        ApiAssertions.assertOmits("captured output", output.getAll(), secrets);
    }

    /** Note faults of the shared note rule (D2, D19): blank, over 500 units, control characters and wrong types. */
    private static List<Object> noteFaults() {
        var faults = new ArrayList<Object>();
        for (Object value : new Object[]{"", "   ", "\n", " \n ", "x".repeat(501), "📦" + "r".repeat(499), "a\u0007b",
                "a\tb", "a\rb", "a\u0000b", "a\u007fb", 7, true, null, List.of("x"), Map.of("a", "b")}) {
            faults.add(value);
        }
        return faults;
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
