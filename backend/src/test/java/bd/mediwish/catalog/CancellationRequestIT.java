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
import org.junit.jupiter.api.function.Executable;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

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
import static bd.mediwish.catalog.DispatchTestApi.keys;
import static bd.mediwish.catalog.PublicCartQuoteIT.encode;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertAll;

/**
 * Ticket 43 on real PostgreSQL with Orders placed over HTTP: IT-43-01 (record, refusals, check order, coordination
 * notes), IT-43-02 (I1: interception fails, the parcel is delivered), IT-43-03 (I1: interception succeeds, the parcel is
 * returned; K7), IT-43-04 (views and exact keys), IT-43-05 (a request moves no money, line or stock) and IT-43-07
 * (secrecy and logs); IT-43-09's statement counts are {@code CancellationRequestPerformanceIT}'s. Every refusal writes
 * nothing and is paired with an accepted command. Release 1 is COD only: no refund or fee obligation exists, so I1's
 * "inspect resulting review obligations" asserts that none was created. Caller, role, media type, body limit and path
 * rules of the routes are {@code RouteAccessIT}'s; the body values are {@code StaffOrderRequestsTest}'s. Notes are
 * asserted by equality or length only and never printed.
 */
@Tag("integration")
@DisplayName("IT-43 cancellation request contract, regression and security (@cross-03-43, @cross-08-43, "
        + "@cross-26-43, @cross-30-43, @cross-33-43, @cross-34-43, @cross-35-43, @cross-38-43, @cross-40-43, "
        + "@cross-41-43, @cross-42-43, @cross-44-43)")
@ExtendWith(OutputCaptureExtension.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class CancellationRequestIT {
    private static final String INVALID = "INVALID_REQUEST";
    private static final String STALE = "STALE_UPDATE";
    private static final String JSON = "application/json";
    private static final String MARKUP = "<img src=x onerror=alert(1)> & \"quoted\"";

    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private DeliveryOutcomeTestApi outcomes;
    private CodCollectionTestApi collections;
    private RefundTestApi refunds;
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
        refunds = new RefundTestApi(collections, outcomes);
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

    // ---- IT-43-01 Record, refusals, check order, coordination notes; IT-43-05 a to c ----

    // IT-43-01: a, b, h and IT-43-05: a (K1, K2, K8, K17; @cross-41-43). The requesting Moderator also confirmed the
    // Order, and who revised another one: their record outlives a demotion (@cross-08-38, @cross-08-39, @cross-08-43).
    @Test
    @Tag("contract")
    @Tag("regression")
    @DisplayName("IT-43-05a A request and three notes on an Out Order, and a request on a Failed Order, change only "
            + "the version and the request rows")
    void aRequestAndNotesAloneChangeNothingButTheVersionAndTheirOwnRows() throws Exception {
        var m = dispatch.person("MODERATOR");
        var k = api.actor("CUSTOMER");
        var d1 = dispatch.deliveryPerson();
        var order = requests.outOrder(k, m.session(), d1);
        var failed = requests.failedOrder(null, moderator, d1);
        String id = order.id();
        var revisions = new OrderRevisionTestApi(cancels);
        var products = revisions.revisionProducts();
        String revised = revisions.threePackOrder(products, k).id();
        revisions.revised(m.session(), revised,
                OrderRevisionTestApi.to(revisions.lineOf(revised, products.pack()), 2));
        var catalog = outcomes.catalogFingerprint();
        var outbox = requests.outbox(id);
        var fingerprint = requests.r1Fingerprint(id);
        var snapshot = outcomes.dispatchedSnapshot(id);
        var history = items(requests.staffView(admin, id), "history");
        long version = review.version(id);
        assertThat(requests.cancelRequestRows(id).request()).isNull();

        String note = syntheticRequestNote();
        var texts = List.of(syntheticCoordinationNote(), syntheticCoordinationNote(), syntheticCoordinationNote());
        var requested = requests.requestedOrder(m.session(), order, CUSTOMER_REQUEST, "  " + note + "\n ");
        assertThat(requested.version()).isEqualTo(version + 1);
        assertThat(requested.orderId()).isEqualTo(id);
        assertThat(requested.trackingNumber()).isEqualTo(order.tracking());
        var requestRow = requests.cancelRequestRows(id).request();
        requests.noted(m.session(), id, texts.get(0));
        requests.noted(moderator2, id, texts.get(1));
        var shown = requests.noted(admin, id, texts.get(2));

        assertThat(shown).as("own rows").containsEntry("status", OUT).containsEntry("version", (int) version + 4);
        var request = cancellationRequest(shown);
        assertThat(request).as("own rows").containsEntry("reason", CUSTOMER_REQUEST).containsEntry("note", note)
                .containsEntry("actor", m.username()).containsEntry("outcome", null);
        assertThat(Instant.parse((String) request.get("at"))).as("own rows").isEqualTo(requestRow.requestedAt());
        var rows = requests.noteRows(id);
        var notes = items(request, "notes");
        assertThat(notes).as("own rows").extracting(entry -> entry.get("note")).containsExactlyElementsOf(texts);
        assertThat(notes).as("own rows").extracting(entry -> entry.get("actor"))
                .containsExactly(m.username(), moderator2.username(), admin.username());
        assertThat(notes).as("own rows").extracting(entry -> Instant.parse((String) entry.get("at")))
                .containsExactlyElementsOf(rows.stream().map(CancellationRequestTestApi.NoteRow::notedAt).toList());
        assertThat(rows).as("own rows").extracting(CancellationRequestTestApi.NoteRow::orderVersion)
                .containsExactly(version + 2, version + 3, version + 4);
        assertThat(rows).as("own rows").extracting(CancellationRequestTestApi.NoteRow::requestId)
                .doesNotContainNull();
        assertThat(rows.get(0).notedAt()).isBeforeOrEqualTo(rows.get(1).notedAt());
        assertThat(requests.cancelRequestRows(id).request()).as("request row unchanged").isEqualTo(requestRow);
        assertThat(requests.requestCount(id)).isOne();

        assertThat(requests.status(id)).as("nothing else").isEqualTo(OUT);
        assertThat(items(shown, "history")).as("nothing else: no History entry").isEqualTo(history);
        assertThat(requests.outbox(id)).as("nothing else: no notice").isEqualTo(outbox);
        assertThat(requests.r1Fingerprint(id)).as("nothing else: money, lines, status and assignment rows")
                .isEqualTo(fingerprint);
        assertThat(outcomes.dispatchedSnapshot(id)).as("nothing else").isEqualTo(snapshot);
        assertThat(dispatch.assignee(id)).as("nothing else").isEqualTo(d1.username());

        var committed = requests.written(id);
        dispatch.changeRole(admin, m.id(), "CUSTOMER");
        assertThat(requests.written(id)).as("after demotion: request, notes and rows").isEqualTo(committed);
        assertThat(review.version(id)).as("after demotion").isEqualTo(version + 4);
        assertThat(requests.outbox(id)).as("after demotion").isEqualTo(outbox);
        var after = requests.staffView(admin, id);
        assertThat(cancellationRequest(after)).as("after demotion").containsEntry("actor", m.username());
        assertThat(items(cancellationRequest(after), "notes").getFirst()).as("after demotion")
                .containsEntry("actor", m.username());
        assertThat(items(after, "history")).as("after demotion: the confirmation still names them")
                .filteredOn(entry -> CONFIRMED.equals(entry.get("status"))).singleElement()
                .satisfies(entry -> assertThat(entry).containsEntry("actor", m.username()));
        assertThat(items(requests.staffView(admin, revised), "revisions").getFirst())
                .as("after demotion: the revision still names them").containsEntry("actor", m.username());

        var failureNotes = outcomes.statusNotes(failed.id());
        assertThat(failureNotes).containsExactly(NOTE);
        var failedFingerprint = requests.r1Fingerprint(failed.id());
        requests.requestedOrder(admin, failed, STORE_CAUSED);
        var shownFailed = requests.noted(moderator, failed.id(), syntheticCoordinationNote());
        assertThat(shownFailed).containsEntry("status", FAILED);
        assertThat(cancellationRequest(shownFailed)).containsEntry("reason", STORE_CAUSED)
                .containsEntry("actor", admin.username()).containsEntry("outcome", null);
        assertThat(CancellationTestApi.lastHistory(shownFailed)).containsEntry("status", FAILED)
                .containsEntry("note", NOTE);
        assertThat(outcomes.statusNotes(failed.id())).as("the failure note is kept").isEqualTo(failureNotes);
        assertThat(requests.r1Fingerprint(failed.id())).as("nothing else on Failed").isEqualTo(failedFingerprint);
        assertThat(outcomes.catalogFingerprint()).as("catalog, discounts and any stock table: no restock")
                .isEqualTo(catalog);
    }

    // IT-43-01: c, d, e and IT-43-05: b (K3, K8; @cross-35-43, @cross-42-43)
    @Test
    @Tag("contract")
    @Tag("regression")
    @DisplayName("IT-43-01c Placed, Confirmed, Ready, Delivered, Returned and Cancelled Orders refuse a request")
    void aRequestNeedsADispatchedOrderAtTheCurrentVersionWithNoEarlierRequest() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var rows = new ArrayList<Executable>();
        for (String status : List.of(PLACED, CONFIRMED, READY, DELIVERED, RETURNED, CANCELLED)) {
            String id = cancels.orderIn(status, null, moderator, d1).id();
            rows.add(row(status, () -> {
                var tables = requests.requestTables();
                for (var staff : List.of(moderator, admin)) {
                    requests.refusedRequest(staff, id, requestBody(review.version(id), CUSTOMER_REQUEST,
                            syntheticRequestNote()), 409, STALE);
                }
                assertThat(requests.cancelRequestRows(id).request()).isNull();
                assertThat(requests.requestTables()).isEqualTo(tables);
            }));
        }

        var out = requests.outOrder(null, moderator, d1);
        var failed = requests.failedOrder(null, moderator, d1);
        for (var order : List.of(out, failed)) {
            requests.requestedOrder(moderator, order, CUSTOMER_REQUEST);
            rows.add(row("second request on " + requests.status(order.id()), () -> {
                var stored = requests.cancelRequestRows(order.id());
                for (var staff : List.of(moderator, moderator2, admin)) {
                    for (String reason : List.of(CUSTOMER_REQUEST, STORE_CAUSED)) {
                        requests.refusedRequest(staff, order.id(), requestBody(review.version(order.id()), reason,
                                syntheticRequestNote()), 409, STALE);
                    }
                }
                assertThat(requests.cancelRequestRows(order.id())).as("the first request stays").isEqualTo(stored);
            }));
        }

        var control = requests.outOrder(null, moderator, d1);
        rows.add(row("version that is not current", () -> {
            long version = review.version(control.id());
            var tables = requests.requestTables();
            var fingerprint = requests.r1Fingerprint(control.id());
            for (long stale : new long[]{version - 1, version + 1, 0}) {   // 0 is a number, not the current version
                requests.refusedRequest(moderator, control.id(), requestBody(stale, CUSTOMER_REQUEST,
                        syntheticRequestNote()), 409, STALE);
            }
            assertThat(requests.cancelRequestRows(control.id()).request()).isNull();
            assertThat(requests.requestTables()).isEqualTo(tables);
            assertThat(requests.r1Fingerprint(control.id())).isEqualTo(fingerprint);
        }));

        String collected = refunds.pendingRequest(api.actor("CUSTOMER"), moderator, d1).id();
        rows.add(row("collected with a pending refund", () -> {
            var collection = collections.collectionText(collected);
            var refundRows = refunds.refundText(collected);
            var money = review.moneyFingerprint(collected);
            var fingerprint = requests.r1Fingerprint(collected);
            requests.refusedRequest(moderator, collected, requestBody(review.version(collected), CUSTOMER_REQUEST,
                    syntheticRequestNote()), 409, STALE);
            requests.refusedRequest(admin, collected, requestBody(review.version(collected), STORE_CAUSED,
                    syntheticRequestNote()), 409, STALE);
            assertThat(collections.collectionText(collected)).as("collection").isEqualTo(collection);
            assertThat(refunds.refundText(collected)).as("the pending refund request").isEqualTo(refundRows);
            assertThat(refunds.openRequests(collected)).isOne();
            assertThat(review.moneyFingerprint(collected)).as("money fingerprint").isEqualTo(money);
            assertThat(requests.r1Fingerprint(collected)).isEqualTo(fingerprint);
            assertThat(requests.cancelRequestRows(collected).request()).isNull();
        }));
        assertAll(rows);

        requests.requestedOrder(moderator, control, CUSTOMER_REQUEST);                  // positive control
    }

    // IT-43-01: f, g (K4, D3) and IT-43-07: the body is checked before the Order, the Order before version and status
    @Test
    @Tag("contract")
    @Tag("security")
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
        // A valid body on an unknown id is the 404 baseline, the same as the staff detail's.
        var baseRequest = requests.request(moderator, unknown, validRequest);
        var baseNote = requests.note(moderator, unknown, validNote);
        var detail404 = checkout.staffDetail(moderator, UUID.randomUUID());
        for (var answer : List.of(baseRequest, baseNote, detail404,
                requests.request(admin, unknown, validRequest), requests.note(admin, unknown, validNote))) {
            assertError(answer, 404, "NOT_FOUND");
            assertThat(withoutRequestId(answer)).as("one 404 for every unknown id")
                    .isEqualTo(withoutRequestId(detail404));
        }
        // A malformed id is a 404 before the body's shape is checked (a well-formed JSON body)...
        var malformedRequest = requests.raw(moderator, requestPath("not-a-uuid"), JSON, wrongRequest);
        var malformedNote = requests.raw(moderator, notePath("not-a-uuid"), JSON, wrongNote);
        for (var answer : List.of(malformedRequest, malformedNote)) {
            assertError(answer, 404, "NOT_FOUND");
            assertThat(withoutRequestId(answer)).as("identical to the unknown id")
                    .isEqualTo(withoutRequestId(detail404));
        }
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

        // One refusal per body rule over HTTP, then the longest note and a line break are accepted.
        long version = review.version(out);
        requests.refusedRequest(moderator, out, requestBody(version, CUSTOMER_REQUEST, "x".repeat(501)), 400, INVALID);
        requests.refusedRequest(moderator, out, requestBody(version, "OTHER", syntheticRequestNote()), 400, INVALID);
        var extraRequest = requestBody(version, CUSTOMER_REQUEST, syntheticRequestNote());
        extraRequest.put("status", RETURNED);
        requests.refusedRequest(moderator, out, extraRequest, 400, INVALID);
        String longest = "\uD83D\uDCE6" + "n".repeat(498);
        assertThat(longest).hasSize(500);
        requests.requestedOrder(moderator, outOrder, STORE_CAUSED, " " + longest + "\n");
        assertThat(cancellationRequest(requests.staffView(moderator, out))).containsEntry("note", longest);
        long requested = review.version(out);
        requests.refusedNote(moderator, out, noteBody(requested, "x".repeat(501)), 400, INVALID);
        var extraNote = noteBody(requested, syntheticCoordinationNote());
        extraNote.put("reason", CUSTOMER_REQUEST);
        requests.refusedNote(moderator, out, extraNote, 400, INVALID);
        var noted = requests.noted(moderator, out, "Line one\nLine two");
        assertThat(items(cancellationRequest(noted), "notes").getLast()).containsEntry("note", "Line one\nLine two");
    }

    // IT-43-01: i Note refusals (K17)
    @Test
    @Tag("contract")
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

        // Stale version and the 21st note on one open request; the 20th is accepted.
        var open = requests.outOrder(null, moderator, d1);
        requests.requestedOrder(moderator, open, CUSTOMER_REQUEST);
        requests.refusedNote(moderator, open.id(), noteBody(review.version(open.id()) - 1, note), 409, STALE);
        assertThat(requests.noteRows(open.id())).isEmpty();
        for (int i = 0; i < MAX_NOTES; i++) requests.noted(i % 2 == 0 ? moderator : admin, open.id(), note + " " + i);
        assertThat(requests.noteRows(open.id())).hasSize(MAX_NOTES);
        requests.refusedNote(moderator, open.id(), noteBody(review.version(open.id()), note), 409, STALE);
        assertThat(requests.noteRows(open.id())).as("the 21st note is not stored").hasSize(MAX_NOTES);
        assertThat(items(cancellationRequest(requests.staffView(moderator, open.id())), "notes")).hasSize(MAX_NOTES);
    }

    // ---- IT-43-02, IT-43-03 and IT-43-05 d, e: the outcomes of a request ----

    // IT-43-02 and IT-43-05 d (K5, K8, AC4; @cross-26-43, @cross-35-43, @cross-41-43, @cross-42-43)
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

        // The Ticket 42 collection of the payable still works, and the request row is untouched.
        var collected = collections.recorded(moderator, id, null, null);
        assertThat(CodCollectionTestApi.expectPayment(collected))
                .containsEntry("state", CodCollectionTestApi.COLLECTED);
        assertThat(collections.activeRows(id)).as("one active collection").hasSize(1);
        assertThat(refunds.refundRows(id)).as("no refund request").isEmpty();
        assertThat(requests.cancelRequestRows(id).request()).as("the request row is untouched").isNotNull();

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

    // IT-43-03 and IT-43-05 e (K6, K8; @cross-26-43, @cross-30-43, @cross-41-43, @cross-42-43)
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
        var money = review.moneyFingerprint(id);

        var shown = requests.staffDetail(outcomes.returned(admin, id, version));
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
        assertThat(collections.collectionText(id)).as("no cod_collections row").isEmpty();
        assertThat(refunds.refundText(id)).as("no refund_requests row").isEmpty();
        assertThat(review.moneyFingerprint(id)).as("money fingerprint").isEqualTo(money);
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

    // ---- IT-43-04 Views and exact keys; IT-43-07 markup and secrecy ----

    // IT-43-04: K9; IT-43-01: j self-service closed (@cross-33-43, @cross-30-43, @cross-34-43, @cross-38-43,
    // @cross-40-43, @cross-44-43)
    @Test
    @Tag("contract")
    @Tag("security")
    @DisplayName("IT-43-04 views: staff, queue, delivery, customer and guest keys are pinned; no leaks (@cross-33-43, "
            + "@cross-30-43, @cross-34-43, @cross-38-43, @cross-40-43, @cross-44-43)")
    void everyViewHasTheExactKeysAndCustomerAndDeliveryViewsHoldNoRequestDetail() throws Exception {
        var k = api.actor("CUSTOMER");
        var d1 = dispatch.deliveryPerson();
        var account = requests.outOrder(k, moderator, d1);
        var guest = requests.outOrder(null, moderator, d1);
        var plainOut = requests.outOrder(null, moderator, d1);
        String coordination = MARKUP + " again";
        var history = OrderHistoryIT.page(checkout.history(k, ""));

        // Before any request every view says "not requested".
        assertThat(cancels.optionShown(account)).isEqualTo(SUPPORT);
        assertThat(cancels.optionShown(guest)).isEqualTo(SUPPORT);
        assertThat(requests.queueItem(moderator, "", account.id())).containsEntry("cancellationRequested", false);
        assertThat(dispatch.item(d1.session(), OUT, account.id())).containsEntry("cancellationRequested", false);
        assertThat(requests.staffView(moderator, account.id())).containsEntry("cancellationRequest", null);

        requests.requestedOrder(moderator, account, CUSTOMER_REQUEST, MARKUP);
        requests.requestedOrder(admin, guest, STORE_CAUSED, MARKUP);
        var secrets = new ArrayList<>(List.of(MARKUP, "onerror", "alert(1)", moderator.username(),
                moderator2.username(), admin.username(), CUSTOMER_REQUEST, STORE_CAUSED));
        for (var order : List.of(account, guest)) {
            requests.noted(moderator2, order.id(), coordination);
            var stored = requests.cancelRequestRows(order.id());
            assertThat(stored.request().note()).as("literal in the database").isEqualTo(MARKUP);
            assertThat(stored.notes().getFirst().note()).isEqualTo(coordination);
            secrets.add(stored.request().requestId());
            secrets.add(stored.notes().getFirst().requestId());
        }

        // Staff detail, open with a note: the exact request and note keys, the markup literal.
        var open = requests.staffView(moderator, account.id());
        assertThat(List.copyOf(open.keySet())).containsSequence("assignments", "cancellationRequest", "guestAccess");
        var request = cancellationRequest(open);
        assertThat(request.keySet()).containsExactly("reason", "note", "at", "actor", "outcome", "notes");
        assertThat(request).containsEntry("outcome", null).containsEntry("note", MARKUP);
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
        assertThat(keys(item)).doesNotContainAnyElementsOf(List.of("reason", "note", "notes", "actor"));

        // Customer and guest: REQUESTED while open, no request detail, and self-service cancel stays closed.
        assertThat(accountDetail(checkout.detail(k, account.id()))).containsEntry("cancellation", REQUESTED)
                .containsEntry("status", OUT);
        assertThat(tracked(review.customerView(guest))).containsEntry("cancellation", REQUESTED)
                .containsEntry("status", OUT);
        for (var order : List.of(account, guest)) {
            var before = requests.written(order.id());
            long version = review.version(order.id());
            assertError(cancels.selfCancel(order), 409, STALE);
            assertThat(requests.written(order.id())).as("self-service").isEqualTo(before);
            assertThat(review.version(order.id())).as("self-service").isEqualTo(version);
            assertThat(requests.status(order.id())).as("self-service").isEqualTo(OUT);
            assertThat(requests.optionShown(order)).as("self-service").isEqualTo(REQUESTED);
        }
        readsNameNothing(k, account, guest, d1, secrets);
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
        assertThat(dispatch.item(d1.session(), OUT, plainOut.id())).containsEntry("cancellationRequested", false);

        // Both outcome answers on a requested Order carry false; the pickup answer is false.
        var deliveredAnswer = outcomes.delivered(d1.session(), account.id(), review.version(account.id()));
        assertOmits(deliveredAnswer, secrets);
        var delivered = DeliveryOutcomeTestApi.outcomeItem(deliveredAnswer);
        assertThat(delivered).containsEntry("status", DELIVERED).containsEntry("cancellationRequested", false);
        assertThat(delivered.keySet()).containsExactlyElementsOf(DispatchTestApi.ITEM_KEYS);
        var failedResponse = outcomes.failed(d1.session(), guest.id(), review.version(guest.id()), NOTE);
        assertOmits(failedResponse, secrets);
        var failedAnswer = DeliveryOutcomeTestApi.outcomeItem(failedResponse);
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
        readsNameNothing(k, account, guest, d1, secrets);

        assertThat(outcomes.returned(moderator, guest.id(), review.version(guest.id())).statusCode()).isEqualTo(200);
        var afterReturned = requests.staffView(moderator, guest.id());
        assertThat(afterReturned).containsEntry("status", RETURNED);
        assertThat(cancellationRequest(afterReturned)).containsEntry("outcome", RETURNED);
        assertThat(requests.queueItem(moderator, "", guest.id())).containsEntry("cancellationRequested", false);
        assertThat(requests.optionShown(guest)).isEqualTo(NONE);
        assertThat(tracked(review.customerView(guest))).containsEntry("status", RETURNED);
    }

    /** Account detail, history, guest view and the delivery person's Ready and Out lists hold none of the texts. */
    private void readsNameNothing(CatalogTestApi.Actor k, ManualReviewTestApi.Placed account,
                                  ManualReviewTestApi.Placed guest, DispatchTestApi.Person d1, List<String> secrets)
            throws Exception {
        var reads = List.of(checkout.detail(k, account.id()), checkout.history(k, ""),
                checkout.trackedOrder(cancels.open(guest)), dispatch.deliveryOrders(d1.session(), "?status=" + READY),
                dispatch.deliveryOrders(d1.session(), "?status=" + OUT));
        for (var read : reads) {
            assertThat(read.statusCode()).isEqualTo(200);
            assertOmits(read, secrets);
            assertThat(keys(json(read))).doesNotContainAnyElementsOf(NON_STAFF_FORBIDDEN_KEYS);
        }
    }

    // ---- IT-43-07 Logs ----

    // IT-43-07: logs (D19)
    @Test
    @Tag("security")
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

    // ---- Helpers ----

    /** One row of a table of refusals: its failure names the row. */
    private static Executable row(String name, Executable check) {
        return () -> {
            try {
                check.execute();
            } catch (AssertionError failed) {
                throw new AssertionError(name + ": " + failed.getMessage(), failed);
            }
        };
    }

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
