package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.net.http.HttpResponse;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static bd.mediwish.catalog.CancellationRequestTestApi.CUSTOMER_REQUEST;
import static bd.mediwish.catalog.CancellationRequestTestApi.MAX_NOTES;
import static bd.mediwish.catalog.CancellationRequestTestApi.NON_STAFF_FORBIDDEN_KEYS;
import static bd.mediwish.catalog.CancellationRequestTestApi.QUEUE_KEYS;
import static bd.mediwish.catalog.CancellationRequestTestApi.REQUESTED;
import static bd.mediwish.catalog.CancellationRequestTestApi.STORE_CAUSED;
import static bd.mediwish.catalog.CancellationRequestTestApi.cancellationRequest;
import static bd.mediwish.catalog.CancellationRequestTestApi.noteBody;
import static bd.mediwish.catalog.CancellationRequestTestApi.notePath;
import static bd.mediwish.catalog.CancellationRequestTestApi.requestBody;
import static bd.mediwish.catalog.CancellationRequestTestApi.requestPath;
import static bd.mediwish.catalog.CancellationRequestTestApi.syntheticCoordinationNote;
import static bd.mediwish.catalog.CancellationRequestTestApi.syntheticRequestNote;
import static bd.mediwish.catalog.CancellationTestApi.CANCELLED;
import static bd.mediwish.catalog.CancellationTestApi.CONFIRMED;
import static bd.mediwish.catalog.CancellationTestApi.NONE;
import static bd.mediwish.catalog.CancellationTestApi.PLACED;
import static bd.mediwish.catalog.CancellationTestApi.SUPPORT;
import static bd.mediwish.catalog.CancellationTestApi.accountDetail;
import static bd.mediwish.catalog.CancellationTestApi.tracked;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.DELIVERED;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.FAILED;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.NOTE;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.RETURNED;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.DispatchTestApi.Kind.PLAIN;
import static bd.mediwish.catalog.DispatchTestApi.OUT;
import static bd.mediwish.catalog.DispatchTestApi.READY;
import static bd.mediwish.catalog.PublicCartQuoteIT.encode;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 43 IT-43-01 (record, refusals, bodies, coordination notes), IT-43-02 (I1: interception fails, the parcel is
 * delivered), IT-43-03 (I1: interception succeeds, the parcel is returned; K7) and IT-43-04 (views and exact keys
 * pinned in Java) on real PostgreSQL with Orders placed over HTTP. Every refusal is single-cause, writes nothing (the
 * Order's version, its request and note rows and everything a Ticket 37 to 42 command may write are read back) and is
 * paired with an accepted command. Each test builds its own Orders and actors, so a test never depends on another.
 * Release 1 is COD only: no refund or fee obligation exists, so I1's "inspect resulting review obligations" asserts that
 * none was created (implementation plan 2.1). Written test-first: red until Ticket 43 lands.
 */
@Tag("integration")
@Tag("contract")
@DisplayName("IT-43 cancellation request contract (@cross-33-43, @cross-30-43, @cross-34-43, @cross-38-43, "
        + "@cross-40-43, @cross-26-43, @cross-41-43, @cross-42-43, @cross-35-43, @cross-44-43)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class CancellationRequestIT {
    private static final String INVALID = "INVALID_REQUEST";
    private static final String STALE = "STALE_UPDATE";
    private static final String JSON = "application/json";

    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private DeliveryOutcomeTestApi outcomes;
    private CodCollectionTestApi collections;
    private CancellationTestApi cancels;
    private CancellationRequestTestApi requests;
    private CatalogTestApi.Actor moderator;
    private CatalogTestApi.Actor moderator2;
    private CatalogTestApi.Actor admin;

    @BeforeAll
    void seed() throws Exception {
        api = DiscountTestApi.start(3, ControlledNotificationProviders.class);
        checkout = new CheckoutApi(api);
        notifications = new NotificationTestApi(checkout);
        review = new ManualReviewTestApi(checkout);
        dispatch = new DispatchTestApi(review);
        outcomes = new DeliveryOutcomeTestApi(dispatch);
        collections = new CodCollectionTestApi(outcomes);
        cancels = new CancellationTestApi(outcomes);
        requests = new CancellationRequestTestApi(cancels);
        moderator = api.actor("MODERATOR");
        moderator2 = api.actor("MODERATOR");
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

    // ---- IT-43-01 Record, refusals, bodies, coordination notes ----

    // IT-43-01: a Request on Out (K1)
    @Test
    @DisplayName("IT-43-01a a Moderator records a request on an Out Order and nothing else changes")
    void aModeratorRecordsARequestOnAnOutOrderAndNothingElseChanges() throws Exception {
        var k = api.actor("CUSTOMER");
        var d1 = dispatch.deliveryPerson();
        var order = requests.outOrder(k, moderator, d1);
        long version = review.version(order.id());
        var fingerprint = requests.r1Fingerprint(order.id());
        var outbox = requests.outbox(order.id());
        int statusRows = outcomes.statusEvents(order.id()).size();
        var historyBefore = items(requests.staffView(moderator, order.id()), "history");
        assertThat(requests.cancelRequestRows(order.id()).request()).isNull();

        String note = "  " + syntheticRequestNote() + "\n ";
        var requested = requests.requestedOrder(moderator, order, CUSTOMER_REQUEST, note);
        assertThat(requested.version()).isEqualTo(version + 1);
        assertThat(requested.orderId()).isEqualTo(order.id());
        assertThat(requested.trackingNumber()).isEqualTo(order.tracking());

        var shown = requests.staffView(moderator, order.id());
        assertThat(shown).containsEntry("status", OUT).containsEntry("version", (int) version + 1);
        var request = cancellationRequest(shown);
        assertThat(request).containsEntry("reason", CUSTOMER_REQUEST).containsEntry("note", note.strip())
                .containsEntry("actor", moderator.username()).containsEntry("outcome", null);
        assertThat(items(request, "notes")).isEmpty();
        var row = requests.cancelRequestRows(order.id()).request();
        assertThat(Instant.parse((String) request.get("at"))).isEqualTo(row.requestedAt());
        assertThat(row.orderVersion()).isEqualTo(version + 1);
        assertThat(requests.requestCount(order.id())).isOne();
        assertThat(outcomes.statusEvents(order.id())).as("no status row for a request").hasSize(statusRows);
        assertThat(items(shown, "history")).as("no History entry for a request").isEqualTo(historyBefore);
        assertThat(requests.outbox(order.id())).as("no outbox row for a request").isEqualTo(outbox);
        assertThat(requests.status(order.id())).isEqualTo(OUT);
        assertThat(requests.r1Fingerprint(order.id())).as("R1 fingerprint").isEqualTo(fingerprint);
        assertThat(dispatch.assignee(order.id())).isEqualTo(d1.username());
    }

    // IT-43-01: b Request on Failed (K2)
    @Test
    @DisplayName("IT-43-01b an Admin records a STORE_CAUSED request on a Failed Order and keeps the failure note")
    void anAdminRecordsAStoreCausedRequestOnAFailedOrderAndTheFailureNoteStays() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var order = requests.failedOrder(null, moderator, d1);
        var before = outcomes.statusNotes(order.id());
        assertThat(before).containsExactly(NOTE);
        var fingerprint = requests.r1Fingerprint(order.id());

        requests.requestedOrder(admin, order, STORE_CAUSED);
        var shown = requests.staffView(admin, order.id());
        assertThat(shown).containsEntry("status", FAILED);
        assertThat(cancellationRequest(shown)).containsEntry("reason", STORE_CAUSED)
                .containsEntry("actor", admin.username()).containsEntry("outcome", null);
        assertThat(outcomes.statusNotes(order.id())).as("Ticket 41 failure note kept").isEqualTo(before);
        assertThat(CancellationTestApi.lastHistory(shown)).containsEntry("status", FAILED).containsEntry("note", NOTE);
        assertThat(requests.r1Fingerprint(order.id())).isEqualTo(fingerprint);
    }

    // IT-43-01: c Pre-dispatch and terminal statuses (K3)
    @Test
    @DisplayName("IT-43-01c Placed, Confirmed, Ready, Delivered, Returned and Cancelled Orders refuse a request")
    void aRequestOnAPreDispatchOrTerminalOrderIsRefusedWithNothingWritten() throws Exception {
        var d1 = dispatch.deliveryPerson();
        for (String status : List.of(PLACED, CONFIRMED, READY, DELIVERED, RETURNED, CANCELLED)) {
            String id = cancels.orderIn(status, null, moderator, d1).id();
            var rows = requests.requestTables();
            for (var staff : List.of(moderator, admin)) {
                requests.refusedRequest(staff, id, requestBody(review.version(id), CUSTOMER_REQUEST,
                        syntheticRequestNote()), 409, STALE);
            }
            assertThat(requests.cancelRequestRows(id).request()).as(status).isNull();
            assertThat(requests.requestTables()).as(status).isEqualTo(rows);
            if (status.equals(READY)) cancels.staffCancelled(moderator, id);   // Ticket 38's staff cancel is the route
        }
        requests.requestedOrder(moderator, requests.outOrder(null, moderator, d1), CUSTOMER_REQUEST);   // control
    }

    // IT-43-01: d Second request (K3)
    @Test
    @DisplayName("IT-43-01d a second request on the same Order is refused whoever sends it")
    void aSecondRequestOnTheSameOrderIsRefusedWithNothingWritten() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var out = requests.outOrder(null, moderator, d1);
        var failed = requests.failedOrder(null, moderator, d1);
        for (var order : List.of(out, failed)) {
            requests.requestedOrder(moderator, order, CUSTOMER_REQUEST);
            var rows = requests.cancelRequestRows(order.id());
            for (var staff : List.of(moderator, moderator2, admin)) {
                for (String reason : List.of(CUSTOMER_REQUEST, STORE_CAUSED)) {
                    requests.refusedRequest(staff, order.id(), requestBody(review.version(order.id()), reason,
                            syntheticRequestNote()), 409, STALE);
                }
            }
            assertThat(requests.cancelRequestRows(order.id())).as("the first request stays").isEqualTo(rows);
        }
    }

    // IT-43-01: e Stale (K3)
    @Test
    @DisplayName("IT-43-01e a stale or future version is refused; the current version records")
    void aStaleVersionIsRefusedAndTheCurrentVersionRecords() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var order = requests.outOrder(null, moderator, d1);
        long version = review.version(order.id());
        var rows = requests.requestTables();
        var fingerprint = requests.r1Fingerprint(order.id());
        for (long stale : new long[]{version - 1, version + 1, 0}) {   // 0 is a valid number, not the current version
            requests.refusedRequest(moderator, order.id(), requestBody(stale, CUSTOMER_REQUEST,
                    syntheticRequestNote()), 409, STALE);
        }
        assertThat(requests.cancelRequestRows(order.id()).request()).isNull();
        assertThat(requests.requestTables()).as("nothing written").isEqualTo(rows);
        assertThat(requests.r1Fingerprint(order.id())).isEqualTo(fingerprint);
        requests.requestedOrder(moderator, order, CUSTOMER_REQUEST);
    }

    // IT-43-01: f Refused bodies (K4)
    @Test
    @DisplayName("IT-43-01f refused bodies are 400 with nothing written, one cause each")
    void everyMalformedRequestBodyIsInvalidWithNothingWritten() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var order = requests.outOrder(null, moderator, d1);
        String id = order.id();
        long version = review.version(id);
        String note = syntheticRequestNote();
        var bodies = new ArrayList<Object>();
        // Note rule: blank, 501 units, control character, lone surrogate (sent as raw JSON).
        for (Object bad : new Object[]{"", "   ", "\n", "x".repeat(501), "a\u0007b", "a\rb", 7, null, Map.of(),
                List.of("x")}) {
            bodies.add(requestBody(version, CUSTOMER_REQUEST, bad));
        }
        bodies.add("{\"version\":" + version + ",\"reason\":\"CUSTOMER_REQUEST\",\"note\":\"\\uD800 lone\"}");
        // Reason rule: lower case, mixed case, blank, null, a number, a list, an unknown code.
        for (Object bad : new Object[]{"customer_request", "Store_Caused", "", "  ", null, 7, List.of(), "REFUND",
                "CANCELLED"}) {
            bodies.add(requestBody(version, bad, note));
        }
        var noReason = requestBody(version, CUSTOMER_REQUEST, note);
        noReason.remove("reason");
        bodies.add(noReason);
        var noNote = requestBody(version, CUSTOMER_REQUEST, note);
        noNote.remove("note");
        bodies.add(noNote);
        // Extra keys: nothing but version, reason and note is accepted.
        for (String key : List.of("status", "outcome", "refund", "fee", "actor")) {
            var extra = requestBody(version, CUSTOMER_REQUEST, note);
            extra.put(key, key.equals("status") ? RETURNED : key.equals("outcome") ? DELIVERED : "x");
            bodies.add(extra);
        }
        // Version rule: missing, negative, fractional, a string, null.
        var noVersion = requestBody(version, CUSTOMER_REQUEST, note);
        noVersion.remove("version");
        bodies.add(noVersion);
        for (Object bad : new Object[]{-1, 1.5, String.valueOf(version), null}) {
            bodies.add(requestBody(bad, CUSTOMER_REQUEST, note));
        }
        // Shape: a list, an empty object, a bare string.
        bodies.add("[]");
        bodies.add("{}");
        bodies.add("\"x\"");
        for (Object body : bodies) {
            requests.refusedRequest(moderator, id, body, 400, INVALID);
        }
        assertThat(requests.cancelRequestRows(id).request()).isNull();

        // Positive controls: exactly 500 units after strip, newlines inside, accepted and stored stripped.
        String longest = "📦" + "n".repeat(498);
        assertThat(longest).hasSize(500);
        requests.requestedOrder(moderator, order, STORE_CAUSED, " " + longest + "\n");
        var inner = requests.outOrder(null, moderator, d1);
        requests.requestedOrder(admin, inner, CUSTOMER_REQUEST, "Line one\nLine two");
    }

    // IT-43-01: g Check order (D3)
    @Test
    @DisplayName("IT-43-01g the checks run body, then Order, then state and version (both routes)")
    void theChecksRunInTheOrderOfTheContract() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String delivered = cancels.orderIn(DELIVERED, null, moderator, d1).id();
        var outOrder = requests.outOrder(null, moderator, d1);
        String out = outOrder.id();
        long deliveredVersion = review.version(delivered);
        String unknown = UUID.randomUUID().toString();
        String wrongRequest = "{\"version\":1,\"reason\":\"customer_request\",\"note\":\"x\"}";
        String wrongNote = "{\"version\":1,\"note\":\"x\",\"reason\":\"x\"}";
        String validRequest = encode(requestBody(deliveredVersion, CUSTOMER_REQUEST, syntheticRequestNote()));
        String validNote = encode(noteBody(deliveredVersion, syntheticCoordinationNote()));
        var before = requests.written(delivered);

        // A bad body beats the Order's state: 400 on a Delivered Order.
        requests.refusedRequest(moderator, delivered, requestBody(deliveredVersion, "customer_request", "x"), 400,
                INVALID);
        requests.refusedNote(moderator, delivered, noteBody(deliveredVersion, ""), 400, INVALID);
        // ... and beats the Order's existence: 400 on an unknown well-formed id.
        assertError(requests.request(moderator, unknown, requestBody(1, "customer_request", "x")), 400, INVALID);
        assertError(requests.note(moderator, unknown, noteBody(1, "")), 400, INVALID);
        // A valid body on an unknown well-formed id is the 404 baseline.
        var baseRequest = requests.request(moderator, unknown, validRequest);
        var baseNote = requests.note(moderator, unknown, validNote);
        assertError(baseRequest, 404, "NOT_FOUND");
        assertError(baseNote, 404, "NOT_FOUND");
        assertThat(withoutRequestId(baseRequest)).isEqualTo(withoutRequestId(baseNote));
        // A malformed id is a 404 before the body's shape is checked (a well-formed JSON body)...
        var malformedRequest = requests.raw(moderator, requestPath("not-a-uuid"), JSON, wrongRequest);
        var malformedNote = requests.raw(moderator, notePath("not-a-uuid"), JSON, wrongNote);
        assertError(malformedRequest, 404, "NOT_FOUND");
        assertError(malformedNote, 404, "NOT_FOUND");
        assertThat(withoutRequestId(malformedRequest)).as("identical to the unknown id").isEqualTo(
                withoutRequestId(baseRequest));
        assertThat(withoutRequestId(malformedNote)).isEqualTo(withoutRequestId(baseNote));
        // ... but unparseable JSON is 400 and a non-JSON media type is 415 first.
        for (String path : List.of(requestPath("not-a-uuid"), notePath("not-a-uuid"))) {
            assertError(requests.raw(moderator, path, JSON, "{\"version\":"), 400, INVALID);
            assertError(requests.raw(moderator, path, "text/plain", validRequest), 415, INVALID);
        }
        // State and version are checked last: a valid body on a Delivered Order and a stale one on Out are 409.
        assertError(requests.request(moderator, delivered, validRequest), 409, STALE);
        assertError(requests.note(moderator, delivered, validNote), 409, STALE);
        assertError(requests.request(moderator, out, requestBody(0, CUSTOMER_REQUEST, syntheticRequestNote())), 409,
                STALE);
        assertThat(requests.written(delivered)).as("nothing written").isEqualTo(before);
        requests.requestedOrder(moderator, outOrder, CUSTOMER_REQUEST);
    }

    // IT-43-01: h Coordination notes (K17)
    @Test
    @DisplayName("IT-43-01h two Moderators and an Admin add coordination notes in order")
    void staffAddCoordinationNotesWhileTheRequestIsOpen() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var order = requests.outOrder(null, moderator, d1);
        requests.requestedOrder(moderator, order, CUSTOMER_REQUEST);
        var requestRow = requests.cancelRequestRows(order.id()).request();
        var fingerprint = requests.r1Fingerprint(order.id());
        var outbox = requests.outbox(order.id());

        String first = syntheticCoordinationNote();
        String second = syntheticCoordinationNote();
        long version = review.version(order.id());
        var afterFirst = requests.noted(moderator2, order.id(), first);
        var afterSecond = requests.noted(admin, order.id(), second);
        assertThat(afterFirst).containsEntry("version", (int) version + 1);
        assertThat(afterSecond).containsEntry("version", (int) version + 2);
        var notes = items(cancellationRequest(afterSecond), "notes");
        assertThat(notes).extracting(entry -> entry.get("note")).containsExactly(first, second);
        assertThat(notes).extracting(entry -> entry.get("actor")).containsExactly(moderator2.username(),
                admin.username());
        var rows = requests.noteRows(order.id());
        assertThat(rows).extracting(CancellationRequestTestApi.NoteRow::orderVersion).containsExactly(version + 1,
                version + 2);
        assertThat(rows).extracting(CancellationRequestTestApi.NoteRow::requestId).doesNotContainNull();
        assertThat(rows.get(0).notedAt()).isBeforeOrEqualTo(rows.get(1).notedAt());
        assertThat(requests.cancelRequestRows(order.id()).request()).as("request row unchanged").isEqualTo(requestRow);
        assertThat(requests.outbox(order.id())).as("no outbox row for a note").isEqualTo(outbox);
        assertThat(requests.r1Fingerprint(order.id())).isEqualTo(fingerprint);
        assertThat(items(afterSecond, "history")).as("no History entry for a note")
                .isEqualTo(items(requests.staffView(admin, order.id()), "history"));

        // A Moderator adds a note on a requested Failed Order too (the request stays open there).
        var failed = requests.failedOrder(null, moderator, d1);
        requests.requestedOrder(admin, failed, STORE_CAUSED);
        requests.noted(moderator, failed.id(), syntheticCoordinationNote());
        assertThat(requests.status(failed.id())).isEqualTo(FAILED);
    }

    // IT-43-01: i Note refusals (K17)
    @Test
    @DisplayName("IT-43-01i note refusals: no request, closed request, stale, 21st note, bad bodies")
    void coordinationNoteRefusalsWriteNothing() throws Exception {
        var d1 = dispatch.deliveryPerson();
        String note = syntheticCoordinationNote();

        // No request on an Out Order.
        var plain = requests.outOrder(null, moderator, d1);
        requests.refusedNote(moderator, plain.id(), noteBody(review.version(plain.id()), note), 409, STALE);

        // After Delivered and after Returned (the request closes with the outcome).
        var delivered = requests.outOrder(null, moderator, d1);
        requests.requestedOrder(moderator, delivered, CUSTOMER_REQUEST);
        DeliveryOutcomeTestApi.outcomeItem(outcomes.delivered(d1.session(), delivered.id(),
                review.version(delivered.id())));
        requests.refusedNote(moderator, delivered.id(), noteBody(review.version(delivered.id()), note), 409, STALE);
        var returned = requests.outOrder(null, moderator, d1);
        requests.requestedOrder(moderator, returned, STORE_CAUSED);
        assertThat(outcomes.returned(admin, returned.id(), review.version(returned.id())).statusCode()).isEqualTo(200);
        requests.refusedNote(moderator, returned.id(), noteBody(review.version(returned.id()), note), 409, STALE);

        // Stale version, 21st note, then the bad bodies, on one open request.
        var open = requests.outOrder(null, moderator, d1);
        requests.requestedOrder(moderator, open, CUSTOMER_REQUEST);
        long version = review.version(open.id());
        requests.refusedNote(moderator, open.id(), noteBody(version - 1, note), 409, STALE);
        long v = version;
        var bodies = new ArrayList<Object>();
        bodies.add(Map.of("version", v, "note", note, "reason", CUSTOMER_REQUEST));
        for (Object bad : new Object[]{"", "   ", "\n", "x".repeat(501), "a\u0007b", 7, null}) {
            bodies.add(noteBody(v, bad));
        }
        bodies.add("{\"version\":" + v + ",\"note\":\"\\uD800 lone\"}");
        bodies.add(Map.of("version", v));
        bodies.add(Map.of("note", note));
        bodies.add("[]");
        for (Object bad : new Object[]{-1, 1.5, String.valueOf(v), null}) {
            bodies.add(noteBody(bad, note));
        }
        for (Object body : bodies) requests.refusedNote(moderator, open.id(), body, 400, INVALID);
        assertThat(requests.noteRows(open.id())).isEmpty();

        for (int i = 0; i < MAX_NOTES; i++) requests.noted(i % 2 == 0 ? moderator : admin, open.id(), note + " " + i);
        assertThat(requests.noteRows(open.id())).hasSize(MAX_NOTES);
        requests.refusedNote(moderator, open.id(), noteBody(review.version(open.id()), note), 409, STALE);
        assertThat(requests.noteRows(open.id())).as("the 21st note is not stored").hasSize(MAX_NOTES);
        assertThat(items(cancellationRequest(requests.staffView(moderator, open.id())), "notes")).hasSize(MAX_NOTES);
    }

    // IT-43-01: j Self-service closed (@cross-38-43)
    @Test
    @DisplayName("IT-43-01j the customer's and the guest's cancel routes stay closed on a requested Out Order")
    void selfServiceCancelStaysRefusedOnARequestedOrder() throws Exception {
        var k = api.actor("CUSTOMER");
        var d1 = dispatch.deliveryPerson();
        var account = requests.outOrder(k, moderator, d1);
        var guest = requests.outOrder(null, moderator, d1);
        for (var order : List.of(account, guest)) {
            assertThat(requests.optionShown(order)).isEqualTo(SUPPORT);
            requests.requestedOrder(moderator, order, CUSTOMER_REQUEST);
            assertThat(requests.optionShown(order)).isEqualTo(REQUESTED);
            var before = requests.written(order.id());
            long version = review.version(order.id());
            assertError(cancels.selfCancel(order), 409, STALE);
            assertThat(requests.written(order.id())).isEqualTo(before);
            assertThat(review.version(order.id())).isEqualTo(version);
            assertThat(requests.status(order.id())).isEqualTo(OUT);
            assertThat(requests.optionShown(order)).isEqualTo(REQUESTED);
        }
    }

    // ---- IT-43-02 I1: interception fails, the parcel is delivered ----

    // IT-43-02: K5
    @Test
    @Tag("regression")
    @DisplayName("IT-43-02 interception fails: request, note, Delivered despite the request (@cross-26-43, "
            + "@cross-41-43, @cross-42-43, @cross-35-43)")
    void aRequestedParcelThatIsDeliveredAnywayIsRecordedAsDelivered() throws Exception {
        var k = api.actor("CUSTOMER");
        var d1 = dispatch.deliveryPerson();
        var order = requests.outOrder(k, moderator, d1);          // K places, M confirms, Ready for D1, D1 picks up
        String id = order.id();
        long v = review.version(id);
        var snapshot = outcomes.dispatchedSnapshot(id);
        var summary = object(requests.staffView(moderator, id).get("summary"));
        var fingerprint = requests.r1Fingerprint(id);
        int statusRows = outcomes.statusEvents(id).size();
        assertThat(outcomes.events(id, "ORDER_DELIVERED")).isZero();

        requests.requestedOrder(moderator, order, CUSTOMER_REQUEST);
        requests.noted(moderator2, id, "Called D1, already at the door");
        assertThat(review.version(id)).isEqualTo(v + 2);
        assertThat(requests.r1Fingerprint(id)).as("R1 fingerprint unchanged until Delivered").isEqualTo(fingerprint);

        // D1's stale Delivered is refused; the reload shows the Order at v + 2 with the flag; the retry is accepted.
        assertError(outcomes.delivered(d1.session(), id, v), 409, STALE);
        var listed = dispatch.item(d1.session(), OUT, id);
        assertThat(listed).containsEntry("version", (int) v + 2).containsEntry("cancellationRequested", true);
        var answer = DeliveryOutcomeTestApi.outcomeItem(outcomes.delivered(d1.session(), id, v + 2));
        assertThat(answer).containsEntry("status", DELIVERED).containsEntry("cancellationRequested", false);

        var shown = requests.staffView(moderator, id);
        assertThat(shown).containsEntry("status", DELIVERED);
        assertThat(cancellationRequest(shown)).containsEntry("outcome", DELIVERED);
        assertThat(items(cancellationRequest(shown), "notes")).hasSize(1);
        assertThat(outcomes.events(id, "ORDER_DELIVERED")).as("one Delivered notice").isOne();
        assertThat(outcomes.events(id, "ORDER_RETURNED")).isZero();
        assertThat(outcomes.dispatchedSnapshot(id)).as("dispatched contents unchanged").isEqualTo(snapshot);
        assertThat(object(shown.get("summary"))).as("fee and payable unchanged").isEqualTo(summary);
        assertThat(dispatch.assignee(id)).isEqualTo(d1.username());
        assertThat(outcomes.statusEvents(id)).extracting(DeliveryOutcomeTestApi.StatusEvent::transition)
                .endsWith("READY_FOR_DELIVERY>OUT_FOR_DELIVERY", "OUT_FOR_DELIVERY>DELIVERED");
        assertThat(outcomes.statusEvents(id)).as("one status row per transition, none for the request or note")
                .hasSize(statusRows + 1);
        assertThat(requests.requestCount(id)).isOne();

        // No obligation (release 1 is COD only): no refund_requests row, and nothing was collected.
        assertThat(refundRows(id)).isZero();
        var payment = CodCollectionTestApi.expectPayment(collections.detail(moderator, id));
        assertThat(payment).containsEntry("state", "NOT_COLLECTED").containsEntry("collected", "0.00");
        var control = cancels.orderIn(DELIVERED, k, moderator, d1);                       // delivered without a request
        assertThat(requests.requestCount(control.id())).isZero();
        assertThat(payment).as("the payment block is that of an Order delivered without a request")
                .isEqualTo(CodCollectionTestApi.expectPayment(collections.detail(moderator, control.id())));
        assertThat(accountDetail(checkout.detail(k, id))).containsEntry("status", DELIVERED);
        assertThat(collections.collectionRows(id)).isEmpty();

        // Variant: D1 records a failed attempt on another requested Out Order; the request stays open.
        var other = requests.outOrder(k, moderator, d1);
        requests.requestedOrder(moderator, other, STORE_CAUSED);
        var failed = DeliveryOutcomeTestApi.outcomeItem(outcomes.failed(d1.session(), other.id(),
                review.version(other.id()), NOTE));
        assertThat(failed).containsEntry("status", FAILED).containsEntry("cancellationRequested", false);
        assertThat(cancellationRequest(requests.staffView(moderator, other.id()))).containsEntry("outcome", null);
        assertThat(requests.optionShown(other)).isEqualTo(REQUESTED);
        assertThat(refundRows(other.id())).isZero();
    }

    // ---- IT-43-03 I1: interception succeeds, the parcel is returned ----

    // IT-43-03: K6
    @Test
    @Tag("regression")
    @DisplayName("IT-43-03 interception succeeds: staff record Returned from Out (@cross-26-43, @cross-41-43, "
            + "@cross-42-43, @cross-30-43)")
    void aRequestedParcelThatComesBackIsRecordedAsReturned() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var g1 = requests.outOrder(null, moderator, d1);
        String id = g1.id();
        var control = collections.deliveredOrder(PLAIN, null, moderator, d1);
        var snapshot = outcomes.dispatchedSnapshot(id);
        requests.requestedOrder(moderator, g1, CUSTOMER_REQUEST);
        long version = review.version(id);

        var shown = StaffOrderIT.detail(outcomes.returned(admin, id, version));
        assertThat(shown).containsEntry("status", RETURNED).containsEntry("version", (int) version + 1);
        var row = outcomes.statusEvents(id).getLast();
        assertThat(row.transition()).isEqualTo("OUT_FOR_DELIVERY>RETURNED");
        assertThat(row.actor()).isEqualTo(admin.username());
        assertThat(row.note()).as("no note on a return").isNull();
        assertThat(row.hasRequestId()).isTrue();
        assertThat(outcomes.statusEvents(id).stream().filter(e -> e.to().equals(RETURNED))).hasSize(1);
        assertThat(cancellationRequest(requests.staffView(admin, id))).containsEntry("outcome", RETURNED);
        assertThat(outcomes.events(id, "ORDER_RETURNED")).isOne();
        assertThat(outcomes.events(id, "ORDER_DELIVERED")).isZero();

        // Replay: refused, still one status row and one notice.
        requests.refusedRequest(admin, id, requestBody(review.version(id), STORE_CAUSED, syntheticRequestNote()), 409,
                STALE);
        assertError(outcomes.returned(admin, id, review.version(id)), 409, STALE);
        assertError(outcomes.returned(admin, id, version), 409, STALE);
        assertThat(outcomes.statusEvents(id).stream().filter(e -> e.to().equals(RETURNED))).hasSize(1);
        assertThat(outcomes.events(id, "ORDER_RETURNED")).isOne();

        // The parcel was never collected and no obligation exists. (AC3 refund/fee reconciliation N/A: release 1 COD,
        // owner decision 2026-12-09.)
        assertThat(outcomes.dispatchedSnapshot(id)).as("dispatched snapshot unchanged").isEqualTo(snapshot);
        assertError(collections.recordCollection(moderator, id, review.version(id), collections.payable(id),
                Instant.now(), null), 409, STALE);
        assertThat(collections.collectionRows(id)).isEmpty();
        assertThat(refundRows(id)).isZero();
        assertThat(CodCollectionTestApi.expectPayment(collections.detail(moderator, id)))
                .containsEntry("state", "NOT_COLLECTED");
        var due = dueIds(moderator);
        assertThat(due).as("the Cash to record queue").contains(control.id()).doesNotContain(id);
    }

    // IT-43-03: K7
    @Test
    @Tag("regression")
    @DisplayName("IT-43-03 K7 Returned from Out needs a recorded request; Failed, retry, then Returned from Out")
    void aReturnFromOutNeedsARequestAndARequestOnFailedSurvivesTheRetry() throws Exception {
        var k = api.actor("CUSTOMER");
        var d1 = dispatch.deliveryPerson();

        // Out without a request: 409, nothing written; then the request-then-return route.
        var out = requests.outOrder(null, moderator, d1);
        var before = requests.written(out.id());
        assertError(outcomes.returned(moderator, out.id(), review.version(out.id())), 409, STALE);
        assertThat(requests.written(out.id())).isEqualTo(before);
        requests.requestedOrder(moderator, out, STORE_CAUSED);
        StaffOrderIT.detail(outcomes.returned(moderator, out.id(), review.version(out.id())));
        assertThat(requests.status(out.id())).isEqualTo(RETURNED);
        assertThat(cancellationRequest(requests.staffView(moderator, out.id()))).containsEntry("reason", STORE_CAUSED)
                .containsEntry("outcome", RETURNED);

        // A request on a Failed Order, a retry, then Returned from Out.
        var failed = requests.failedOrder(k, moderator, d1);
        requests.requestedOrder(moderator, failed, STORE_CAUSED);
        assertThat(requests.optionShown(failed)).isEqualTo(REQUESTED);
        var d2 = dispatch.deliveryPerson();
        outcomes.retried(moderator, failed.id(), d2);
        assertThat(requests.status(failed.id())).isEqualTo(OUT);
        assertThat(requests.optionShown(failed)).as("the request is still open after the retry").isEqualTo(REQUESTED);
        assertThat(dispatch.item(d2.session(), OUT, failed.id())).containsEntry("cancellationRequested", true);
        StaffOrderIT.detail(outcomes.returned(moderator, failed.id(), review.version(failed.id())));
        assertThat(requests.status(failed.id())).isEqualTo(RETURNED);
        assertThat(cancellationRequest(requests.staffView(moderator, failed.id()))).containsEntry("outcome", RETURNED);
        assertThat(outcomes.events(failed.id(), "ORDER_RETURNED")).isOne();
        assertThat(requests.optionShown(failed)).isEqualTo(NONE);

        // A Returned body with a note is invalid; the Order is untouched.
        var withNote = requests.outOrder(null, moderator, d1);
        requests.requestedOrder(moderator, withNote, CUSTOMER_REQUEST);
        var rows = requests.written(withNote.id());
        assertError(outcomes.returned(moderator, withNote.id(),
                DeliveryOutcomeTestApi.failedBody(review.version(withNote.id()), "Back at the store.")), 400, INVALID);
        assertThat(requests.written(withNote.id())).isEqualTo(rows);
        assertThat(requests.status(withNote.id())).isEqualTo(OUT);
    }

    // ---- IT-43-04 Views and exact keys ----

    // IT-43-04: K9
    @Test
    @DisplayName("IT-43-04 views: staff, queue, delivery, customer and guest keys are pinned; no leaks "
            + "(@cross-33-43, @cross-30-43, @cross-34-43, @cross-40-43, @cross-44-43)")
    void everyViewHasTheExactKeysAndCustomerAndDeliveryViewsHoldNoRequestDetail() throws Exception {
        var k = api.actor("CUSTOMER");
        var d1 = dispatch.deliveryPerson();
        var account = requests.outOrder(k, moderator, d1);
        var guest = requests.outOrder(null, moderator, d1);
        var plainOut = requests.outOrder(null, moderator, d1);
        String requestNote = syntheticRequestNote();
        String coordination = syntheticCoordinationNote();
        var history = OrderHistoryIT.page(checkout.history(k, ""));

        // Before any request every view says "not requested".
        assertThat(cancels.optionShown(account)).isEqualTo(SUPPORT);
        assertThat(requests.queueItem(moderator, "", account.id())).containsEntry("cancellationRequested", false);
        assertThat(dispatch.item(d1.session(), OUT, account.id())).containsEntry("cancellationRequested", false);
        assertThat(requests.staffView(moderator, account.id())).containsEntry("cancellationRequest", null);

        for (var order : List.of(account, guest)) {
            requests.requestedOrder(moderator, order, CUSTOMER_REQUEST, requestNote);
            requests.noted(moderator2, order.id(), coordination);
        }

        // Staff detail, open with a note: the exact request and note keys.
        var open = requests.staffView(moderator, account.id());
        assertThat(List.copyOf(open.keySet())).containsSequence("assignments", "cancellationRequest", "guestAccess");
        var request = cancellationRequest(open);
        assertThat(request.keySet()).containsExactly("reason", "note", "at", "actor", "outcome", "notes");
        assertThat(request).containsEntry("outcome", null);
        assertThat(items(request, "notes")).singleElement().satisfies(entry -> {
            assertThat(entry.keySet()).containsExactly("note", "at", "actor");
            assertThat(entry).containsEntry("note", coordination).containsEntry("actor", moderator2.username());
        });

        // Staff queue: the flag is true only while open; the item has exactly its nine keys.
        var item = requests.queueItem(moderator, "", account.id());
        assertThat(List.copyOf(item.keySet())).containsExactlyElementsOf(QUEUE_KEYS);
        assertThat(QUEUE_KEYS).containsSequence("status", "cancellationRequested");
        assertThat(item).containsEntry("status", OUT).containsEntry("cancellationRequested", true);
        assertThat(requests.queueItem(moderator, "", plainOut.id())).containsEntry("cancellationRequested", false);
        assertThat(DispatchTestApi.keys(item)).doesNotContainAnyElementsOf(List.of("reason", "note", "notes", "actor"));

        // Customer and guest: no new key, REQUESTED while open, no reason, note or actor anywhere.
        var accountRaw = checkout.detail(k, account.id());
        var accountView = accountDetail(accountRaw);
        assertThat(accountView).containsEntry("cancellation", REQUESTED).containsEntry("status", OUT);
        var guestRaw = review.customerView(guest);
        var guestView = tracked(guestRaw);
        assertThat(guestView).containsEntry("cancellation", REQUESTED).containsEntry("status", OUT);
        for (var view : List.of(accountView, guestView)) {
            assertThat(DispatchTestApi.keys(view)).as("no request detail").doesNotContainAnyElementsOf(
                    NON_STAFF_FORBIDDEN_KEYS);
        }
        var secrets = List.of(requestNote, coordination, moderator.username(), moderator2.username(), CUSTOMER_REQUEST);
        assertOmits(accountRaw, secrets);
        assertOmits(guestRaw, secrets);
        assertThat(OrderHistoryIT.page(checkout.history(k, ""))).as("K's history list unchanged").isEqualTo(history);

        // Staff guest-Order search: unchanged keys, the real status, no chip.
        var search = checkout.staffGuestSearch(moderator, Map.of("trackingNumber", guest.tracking()));
        assertThat(search.statusCode()).isEqualTo(200);
        assertThat(items(json(search), "items")).singleElement().satisfies(entry -> {
            assertThat(entry.keySet()).containsExactly("id", "trackingNumber", "placedAt", "recipientName", "mobile",
                    "status", "total");
            assertThat(entry).containsEntry("status", OUT);
        });
        assertOmits(search, secrets);

        // Delivery: the flag only at Out, never the note, reason or actor.
        var listed = dispatch.item(d1.session(), OUT, account.id());
        assertThat(listed.keySet()).containsExactlyElementsOf(DispatchTestApi.ITEM_KEYS);
        assertThat(listed).containsEntry("cancellationRequested", true);
        assertOmits(dispatch.deliveryOrders(d1.session(), "?status=" + OUT), secrets);
        assertThat(dispatch.item(d1.session(), OUT, plainOut.id())).containsEntry("cancellationRequested", false);

        // Both outcome answers on a requested Order carry false; the pickup answer is false.
        var delivered = DeliveryOutcomeTestApi.outcomeItem(outcomes.delivered(d1.session(), account.id(),
                review.version(account.id())));
        assertThat(delivered).containsEntry("status", DELIVERED).containsEntry("cancellationRequested", false);
        assertThat(delivered.keySet()).containsExactlyElementsOf(DispatchTestApi.ITEM_KEYS);
        var failedAnswer = DeliveryOutcomeTestApi.outcomeItem(outcomes.failed(d1.session(), guest.id(),
                review.version(guest.id()), NOTE));
        assertThat(failedAnswer).containsEntry("status", FAILED).containsEntry("cancellationRequested", false);
        assertThat(failedAnswer.keySet()).containsExactlyElementsOf(DispatchTestApi.ITEM_KEYS);
        var ready = dispatch.readyOrder(PLAIN, null, moderator, d1);
        var pickup = dispatch.pickedUp(d1, ready.id());
        assertThat(pickup).containsEntry("cancellationRequested", false);
        assertThat(pickup.keySet()).containsExactlyElementsOf(DispatchTestApi.ITEM_KEYS);

        // After the outcome: staff detail carries it; the queue chip and the customer option close.
        var afterDelivered = requests.staffView(moderator, account.id());
        assertThat(cancellationRequest(afterDelivered)).containsEntry("outcome", DELIVERED);
        assertThat(cancellationRequest(afterDelivered).keySet()).containsExactly("reason", "note", "at", "actor",
                "outcome", "notes");
        assertThat(requests.queueItem(moderator, "", account.id())).containsEntry("cancellationRequested", false);
        assertThat(cancels.optionShown(account)).isEqualTo(NONE);
        assertThat(requests.optionShown(guest)).as("a failed attempt keeps the request open").isEqualTo(REQUESTED);
        assertThat(requests.queueItem(moderator, "", guest.id())).containsEntry("cancellationRequested", true);

        assertThat(outcomes.returned(moderator, guest.id(), review.version(guest.id())).statusCode()).isEqualTo(200);
        var afterReturned = requests.staffView(moderator, guest.id());
        assertThat(afterReturned).containsEntry("status", RETURNED);
        assertThat(cancellationRequest(afterReturned)).containsEntry("outcome", RETURNED);
        assertThat(requests.queueItem(moderator, "", guest.id())).containsEntry("cancellationRequested", false);
        assertThat(requests.optionShown(guest)).isEqualTo(NONE);
        assertThat(tracked(review.customerView(guest))).containsEntry("status", RETURNED);
    }

    // ---- Helpers ----

    private long refundRows(String orderId) throws Exception {
        return api.database().single("SELECT count(*) FROM refund_requests WHERE order_id = ?::uuid", Long.class,
                orderId);
    }

    /** Every id of the Cash to record queue, paging until the end. */
    private List<String> dueIds(CatalogTestApi.Actor actor) throws Exception {
        var ids = new ArrayList<String>();
        for (int page = 0; ; page++) {
            var answer = StaffOrderIT.queue(collections.due(actor, "?collection=DUE&page=" + page));
            items(answer, "items").forEach(item -> ids.add((String) item.get("id")));
            if ((page + 1) * 20 >= ((Number) answer.get("totalItems")).intValue()) return ids;
        }
    }

    private static Map<String, Object> withoutRequestId(HttpResponse<String> response) {
        var body = new HashMap<>(json(response));
        body.remove("requestId");
        return body;
    }
}
