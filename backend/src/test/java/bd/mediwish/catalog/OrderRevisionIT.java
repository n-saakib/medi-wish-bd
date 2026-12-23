package bd.mediwish.catalog;

import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.math.BigDecimal;
import java.net.http.HttpResponse;
import java.text.MessageFormat;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.HashMap;
import java.util.UUID;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Locale;
import java.util.ResourceBundle;
import java.util.concurrent.Callable;

import bd.mediwish.notification.NotificationSignals;
import bd.mediwish.testsupport.ApiAssertions;

import static bd.mediwish.catalog.CancellationTestApi.CANCELLED;
import static bd.mediwish.catalog.CancellationTestApi.CONFIRMED;
import static bd.mediwish.catalog.CancellationTestApi.PLACED;
import static bd.mediwish.catalog.CancellationTestApi.REASON;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.DELIVERED;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.FAILED;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.RETURNED;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.DispatchTestApi.OUT;
import static bd.mediwish.catalog.DispatchTestApi.READY;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.catalog.OrderRevisionTestApi.accountDetail;
import static bd.mediwish.catalog.OrderRevisionTestApi.body;
import static bd.mediwish.catalog.OrderRevisionTestApi.change;
import static bd.mediwish.catalog.OrderRevisionTestApi.changes;
import static bd.mediwish.catalog.OrderRevisionTestApi.staffDetail;
import static bd.mediwish.catalog.OrderRevisionTestApi.syntheticAgreementNote;
import static bd.mediwish.catalog.OrderRevisionTestApi.text;
import static bd.mediwish.catalog.OrderRevisionTestApi.to;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static bd.mediwish.testsupport.ApiAssertions.assertOmits;
import static org.assertj.core.api.Assertions.tuple;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 39 IT-39-01 (contract), IT-39-03 (review invalidation and the dispatch gate), IT-39-05 (order of the checks,
 * views and logs), IT-39-07 (statement counts and payloads), IT-39-09 (notices) and IT-39-10 (the empty Order) on real
 * PostgreSQL with Orders placed over HTTP. Expected figures come from the accepted {@code order_lines} snapshot (the
 * oracle in {@link OrderRevisionTestApi}) and literals, never from production code or current prices. Every refusal
 * writes nothing and is paired with an accepted command. Each test seeds its own Products in a fresh Category and its
 * own actors, so a test never depends on another. The chain, the cap, the snapshot prices and the placement replay are
 * in {@link OrderRevisionRegressionIT}; races, the failed commit and the restart in
 * {@link OrderRevisionConcurrencyIT}; callers, media types, the body bound and path shapes in {@link RouteAccessIT};
 * body values in {@code order/StaffOrderRequestsTest}.
 */
@Tag("integration")
@DisplayName("IT-39 order revision contract and security (@cross-03-39, @cross-08-39, @cross-26-39, @cross-30-39, "
        + "@cross-33-39, @cross-34-39, @cross-37-39, @cross-38-39, @cross-40-39, @cross-41-39, @cross-42-39, "
        + "@cross-44-39, @cross-52-39, @cross-53-39)")
@ExtendWith(OutputCaptureExtension.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class OrderRevisionIT {
    private static final String REVISED = "ORDER_REVISED";
    private static final String MARKUP = "<img src=x onerror=alert(1)> & \"quoted\"";
    private static final ResourceBundle MESSAGES = ResourceBundle.getBundle("messages", Locale.ROOT);

    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private DeliveryOutcomeTestApi outcomes;
    private CancellationTestApi cancels;
    private OrderRevisionTestApi revisions;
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
        revisions = new OrderRevisionTestApi(cancels);
        requests = new CancellationRequestTestApi(cancels);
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

    // ---- IT-39-01 Contract: the command and its effects ----

    /** One accepted revision: what is sent, and the literal items and saving it must record. */
    private record Reduction(String label, ManualReviewTestApi.Placed order, CatalogTestApi.Actor by, String status,
                             Map<Integer, Integer> to, String items, String saving) {}

    // IT-39-01: a, b, c, d and IT-39-10: a, c (AC1, AC2). Every line to zero is refused in each revisable status; the
    // Order is cancelled instead (the cancel after a revision is a row of OrderRevisionConcurrencyIT).
    @Test
    @Tag("contract")
    @DisplayName("IT-39-01a Moderator reduces a pack: current figures follow the accepted snapshot")
    void aModeratorReducesAPackAndTheRecordHoldsTheNewFigures() throws Exception {
        var p = revisions.revisionProducts();
        var k = api.actor("CUSTOMER");
        var d1 = dispatch.deliveryPerson();
        var placed = revisions.threePackOrder(p, k);
        var confirmed = revisions.threePackOrder(p, k);
        revisions.confirm(moderator, confirmed);
        var ready = revisions.threePackOrder(p, k);
        var readyOrder = revisions.ready(moderator, ready, d1, false);
        var assignments = dispatch.assignmentRows(ready.id());
        // Every Order of these Products has the pack line and the plain line at the same numbers.
        int pack = revisions.lineOf(placed.id(), p.pack());
        int plain = revisions.lineOf(placed.id(), p.plain());
        assertThat(revisions.accepted(placed.id()))
                .extracting(OrderRevisionTestApi.Accepted::unitPrice, OrderRevisionTestApi.Accepted::unitSaving)
                .containsExactlyInAnyOrder(
                        tuple(OrderRevisionTestApi.PACK_UNIT_PRICE, OrderRevisionTestApi.PACK_UNIT_SAVING),
                        tuple(OrderRevisionTestApi.PLAIN_UNIT_PRICE, new BigDecimal("0.00")));

        for (var row : List.of(
                new Reduction("Placed", placed, moderator, PLACED, to(pack, 2), "66.50", "6.00"),
                new Reduction("Confirmed", confirmed, admin, CONFIRMED, to(plain, 0), "81.00", "9.00"),
                new Reduction("Ready, assigned", ready, moderator, READY, to(pack, 2, plain, 0), "54.00", "6.00"))) {
            String id = row.order().id();
            var statuses = review.statusChanges(id);
            revisions.refusedNow(row.by(), id, changes(to(pack, 0, plain, 0)), 400, "INVALID_REQUEST");
            assertThat(review.statusChanges(id)).as(row.label()).isEqualTo(statuses);
            assertThat(revisions.revisionRows(id)).as(row.label()).isEmpty();

            var fingerprint = review.moneyFingerprint(id);
            long version = review.version(id);
            int contents = review.contentsRevision(id);
            var lines = revisions.accepted(id);
            var lineRows = dispatch.lineRows(id);
            String note = syntheticAgreementNote();

            var sent = Instant.now();
            var response = revisions.revise(row.by(), id, version, changes(row.to()), "  " + note + "\n ");
            var answered = Instant.now();
            var shown = staffDetail(response);
            assertThat(shown).as(row.label()).containsEntry("version", (int) version + 1).containsEntry("revision", 2)
                    .containsEntry("status", row.status());
            revisions.assertRevised(shown, id, row.to());
            var expected = revisions.expected(id, row.to());
            assertThat(object(shown.get("summary"))).as(row.label()).containsEntry("items", row.items())
                    .containsEntry("saving", row.saving());

            var records = revisions.revisionRows(id);
            assertThat(records).as(row.label() + ": record").hasSize(1);
            var record = records.getFirst();
            assertThat(record.number()).isEqualTo(2);
            assertThat(record.orderVersion()).isEqualTo(version + 1);
            assertThat(record.note()).as("stripped note").isEqualTo(note);
            assertThat(record.actor()).isEqualTo(revisions.username(row.by()));
            assertThat(record.requestId()).isEqualTo(response.headers().firstValue("X-Request-ID").orElseThrow());
            assertThat(record.at()).isBetween(sent.minusSeconds(1), answered.plusSeconds(1))
                    .isEqualTo(Instant.parse((String) items(shown, "revisions").getFirst().get("at")));
            assertThat(record.items()).isEqualByComparingTo(row.items()).isEqualByComparingTo(expected.items());
            assertThat(record.saving()).isEqualByComparingTo(row.saving()).isEqualByComparingTo(expected.saving());
            assertThat(record.total()).isEqualByComparingTo(expected.total());
            assertThat(record.fee()).as("delivery fee kept").isEqualByComparingTo(expected.fee());
            var wanted = new ArrayList<String>();
            for (var line : lines) {
                int quantity = row.to().getOrDefault(line.line(), line.quantity());
                wanted.add(line.line() + ":" + line.quantity() + ">" + quantity + "="
                        + text(line.unitPrice().multiply(BigDecimal.valueOf(quantity))));
            }
            assertThat(record.lines()).as(row.label() + ": record lines").containsExactlyElementsOf(wanted);
            assertThat(items(items(shown, "revisions").getFirst(), "changes")).hasSize(row.to().size());

            assertThat(revisions.revisionNumber(id)).as(row.label() + ": order").isEqualTo(2);
            assertThat(revisions.payable(id)).isEqualByComparingTo(expected.total());
            assertThat(review.version(id)).as(row.label()).isEqualTo(version + 1);
            assertThat(cancels.storedStatus(id)).as(row.label()).isEqualTo(row.status());
            assertThat(review.contentsRevision(id)).as("unflagged: contents revision").isEqualTo(contents);
            assertThat(revisions.accepted(id)).as("accepted lines").isEqualTo(lines);
            assertThat(dispatch.lineRows(id)).as("order_lines unchanged").isEqualTo(lineRows);
            assertThat(review.moneyFingerprint(id)).as("accepted fingerprint").isEqualTo(fingerprint);
            assertThat(review.statusChanges(id)).as("no status row").isEqualTo(statuses);
            assertThat(revisions.revisionEvents(id)).as(row.label()).isOne();
            assertThat(review.outboxEvents(id)).contains(REVISED);
        }

        // The removed line stays in the original figures; one line is left.
        var view = revisions.staffView(moderator, confirmed.id());
        var removed = items(view, "lines").stream().filter(l -> l.get("line").equals(plain)).findFirst().orElseThrow();
        assertThat(removed).containsEntry("quantity", 0).containsEntry("originalQuantity", 1)
                .containsEntry("lineTotal", "0.00").containsEntry("originalLineTotal", "12.50");
        assertThat(items(view, "lines")).hasSize(2);
        assertThat(review.version(ready.id())).isEqualTo(readyOrder.version() + 1);
        assertThat(dispatch.assignee(ready.id())).isEqualTo(d1.username());
        assertThat(dispatch.assignmentRows(ready.id())).as("assignment rows unchanged").isEqualTo(assignments);
        assertThat(object(revisions.staffView(moderator, ready.id()).get("deliveryPerson")))
                .containsEntry("username", d1.username()).containsEntry("eligible", true);
    }

    // IT-39-01: e, IT-39-04: e, IT-39-10: d and IT-43-05: c (AC1, K4, K8; @cross-39-43, @cross-40-39, @cross-41-39)
    @Test
    @Tag("contract")
    @Tag("regression")
    @DisplayName("IT-39-01e Out, Failed, Delivered, Returned and Cancelled Orders are not revisable")
    void orderPastDispatchOrTerminalCannotBeRevised() throws Exception {
        var k = api.actor("CUSTOMER");
        var d1 = dispatch.deliveryPerson();
        var p = revisions.revisionProducts();
        var orders = new LinkedHashMap<String, ManualReviewTestApi.Placed>();
        for (String status : List.of(OUT, FAILED, DELIVERED, RETURNED)) {
            orders.put(status, revisions.threePackIn(status, p, k, moderator, d1));
        }
        for (String label : List.of("Out, revised before dispatch", "Out, cancellation requested")) {
            var order = revisions.threePackOrder(p, k);
            revisions.revised(moderator, order.id(), to(revisions.lineOf(order.id(), p.pack()), 2));
            revisions.ready(moderator, order, d1, false);
            dispatch.pickedUp(d1, order.id());
            orders.put(label, order);
        }
        var requested = orders.get("Out, cancellation requested");
        requests.requestedOrder(admin, requested, CancellationRequestTestApi.CUSTOMER_REQUEST);
        var byStaff = revisions.threePackOrder(p, k);
        assertThat(cancels.staffCancel(moderator, byStaff.id(), review.version(byStaff.id()), REASON).statusCode())
                .isEqualTo(200);
        orders.put("Cancelled by staff", byStaff);
        var byCustomer = revisions.threePackOrder(p, k);
        assertThat(cancels.selfCancel(byCustomer).statusCode()).isEqualTo(200);
        orders.put("Cancelled by the customer", byCustomer);
        var byRejection = revisions.flaggedMixedOrder(p, k);
        assertThat(review.reject(moderator, byRejection.id(), review.version(byRejection.id()),
                "Synthetic rejection reason.").statusCode()).isEqualTo(200);
        orders.put("Cancelled by rejection", byRejection);

        for (var entry : orders.entrySet()) {
            String label = entry.getKey();
            String id = entry.getValue().id();
            boolean out = label.startsWith("Out") || label.equals(OUT);
            assertThat(cancels.storedStatus(id)).as(label).isEqualTo(out ? OUT
                    : label.startsWith("Cancelled") ? CANCELLED : label);
            long version = review.version(id);
            Integer dispatched = dispatch.dispatchedRevision(id);
            var card = out ? dispatch.item(d1.session(), OUT, id) : null;
            var lineRows = dispatch.lineRows(id);
            var revisionRows = revisions.revisionText(id);
            int number = revisions.revisionNumber(id);
            var fingerprint = requests.r1Fingerprint(id);
            var everyLine = new ArrayList<Map<String, Object>>();
            for (var line : revisions.accepted(id)) everyLine.add(change(line.line(), 0));
            // A valid reduction on every build, refused for the status alone; every line to zero is not a 400 here.
            var one = List.of(change(revisions.lineOf(id, p.pack()), 1));
            for (var changes : List.of(one, everyLine)) {
                revisions.refused(moderator, id, body(version, changes, syntheticAgreementNote()),
                        409, "STALE_UPDATE");
            }
            if (label.equals(OUT) || label.equals(DELIVERED)) {
                // The body is parsed before the Order is read.
                var extra = body(version, one, syntheticAgreementNote());
                extra.put("reason", "x");
                revisions.refused(moderator, id, extra, 400, "INVALID_REQUEST");
            }
            assertThat(dispatch.dispatchedRevision(id)).as(label + ": dispatched revision").isEqualTo(dispatched);
            assertThat(dispatch.lineRows(id)).as(label + ": line rows").isEqualTo(lineRows);
            assertThat(revisions.revisionText(id)).as(label + ": revision rows").isEqualTo(revisionRows);
            assertThat(revisions.revisionNumber(id)).as(label).isEqualTo(number);
            assertThat(requests.r1Fingerprint(id)).as(label + ": backend R1 fingerprint").isEqualTo(fingerprint);
            if (out) assertThat(dispatch.item(d1.session(), OUT, id)).as(label + ": delivery card").isEqualTo(card);
        }
        assertThat(revisions.revisionRows(orders.get("Out, revised before dispatch").id())).hasSize(1);
        assertThat(revisions.revisionRows(requested.id())).hasSize(1);
        // Positive control: a Ready Order is revisable.
        var ready = revisions.ready(moderator, revisions.threePackOrder(p, k), d1, false);
        revisions.revised(moderator, ready.id(), to(revisions.lineOf(ready.id(), p.pack()), 2));
    }

    // IT-39-01: f (D3: version before content; the controller parses first) and IT-39-05: identical 404s
    @Test
    @Tag("contract")
    @Tag("security")
    @DisplayName("IT-39-01f A stale version is refused before the content is read; a typed fault is a 400")
    void aStaleVersionIsRefusedBeforeTheContentAndBadTypesAreRefusedFirst() throws Exception {
        var p = revisions.revisionProducts();
        var order = revisions.threePackOrder(p, api.actor("CUSTOMER"));
        String id = order.id();
        int pack = revisions.lineOf(id, p.pack());
        revisions.confirm(moderator, order);
        String note = syntheticAgreementNote();

        var untouched = revisions.written(id);
        var unknown = body(1, List.of(change(1, 0)), note);
        var answers = new ArrayList<HttpResponse<String>>();
        for (var caller : List.of(moderator, admin)) {
            for (Object other : List.of(UUID.randomUUID(), "not-a-uuid")) {
                answers.add(revisions.revise(caller, other, unknown));
            }
        }
        for (var answer : answers) {
            assertError(answer, 404, "NOT_FOUND");
            assertOmits(answer, List.of(order.id(), order.tracking()));
        }
        assertThat(answers).extracting(OrderRevisionIT::withoutRequestId)
                .containsOnly(withoutRequestId(answers.getFirst()));
        assertThat(revisions.written(id)).isEqualTo(untouched);

        long current = review.version(id);
        record Refusal(long version, Object quantity, int status, String code) {}
        for (var row : List.of(new Refusal(current - 1, 2, 409, "STALE_UPDATE"),
                new Refusal(current - 1, 4, 409, "STALE_UPDATE"),           // an increase: the version comes first
                new Refusal(current + 1, 2, 409, "STALE_UPDATE"),
                new Refusal(current - 1, "2", 400, "INVALID_REQUEST"))) {   // a bad type: the parser comes first
            revisions.refused(moderator, id, body(row.version(),
                    List.of(change(pack, row.quantity())), note), row.status(), row.code());
        }
        var shown = revisions.revised(moderator, id, to(pack, 2));
        revisions.assertRevised(shown, id, to(pack, 2));
    }

    // IT-39-01: g and IT-39-04: c (AC1; @cross-14-39): only reductions of existing lines, never prices, units or lines
    @Test
    @Tag("contract")
    @Tag("regression")
    @DisplayName("IT-39-01g Increases, unchanged, unknown and repeated lines and bad quantities are refused with 400")
    void editsThatAreNotReductionsAreRefusedAndNothingIsWritten() throws Exception {
        var p = revisions.revisionProducts();
        var order = revisions.threePackOrder(p, api.actor("CUSTOMER"));
        String id = order.id();
        int pack = revisions.lineOf(id, p.pack());
        int plain = revisions.lineOf(id, p.plain());
        var addition = change(pack, 2);
        addition.put("productId", p.flagged());
        var replacement = new LinkedHashMap<String, Object>();
        replacement.put("productId", p.flagged());
        var priced = change(pack, 2);
        priced.put("unitPrice", "1.00");
        var saleUnit = change(pack, 2);
        saleUnit.put("saleUnit", "Tablet");
        var unit = change(pack, 2);
        unit.put("unit", "TABLET");
        var bad = new ArrayList<List<Map<String, Object>>>();
        bad.add(List.of(change(pack, 4)));                                          // increase
        bad.add(List.of(change(pack, 25)));                                         // 25 single units for 3 packs
        bad.add(List.of(change(pack, 3)));                                          // unchanged only
        bad.add(List.of(change(3, 0)));                                             // unknown line on a 2-line Order
        bad.add(List.of(change(0, 0)));                                             // line 0
        bad.add(List.of(addition));                                                 // addition (extra productId key)
        bad.add(List.of(change(pack, 0), replacement));                             // replacement
        bad.add(List.of(change(pack, 2), change(pack, 1)));                         // repeated line
        bad.add(List.of(change(pack, -1)));
        bad.add(List.of(change(pack, 2.5)));
        bad.add(List.of(change(pack, "2")));
        bad.add(List.of(change(pack, null)));
        bad.add(List.of(priced));
        bad.add(List.of(saleUnit));
        bad.add(List.of(unit));
        bad.add(List.of());                                                         // no change at all
        for (var changes : bad) revisions.refusedNow(moderator, id, changes, 400, "INVALID_REQUEST");

        long version = review.version(id);
        var one = List.of(change(pack, 2));
        revisions.refused(moderator, id, body(version, one, "a\u0007b"), 400, "INVALID_REQUEST");
        var extra = body(version, one, syntheticAgreementNote());
        extra.put("total", "x");
        revisions.refused(moderator, id, extra, 400, "INVALID_REQUEST");

        // Positive control, then an already-removed line.
        var shown = revisions.revised(moderator, id, to(plain, 0));
        revisions.assertRevised(shown, id, to(plain, 0));
        revisions.refusedNow(moderator, id, List.of(change(plain, 0), change(pack, 2)), 400, "INVALID_REQUEST");
        assertThat(revisions.revisionRows(id)).hasSize(1);
        assertThat(revisions.revisionEvents(id)).as("one notice per accepted command").isOne();

        // A 500-unit note (the astral character counts as two UTF-16 units) and a note with a line break are accepted.
        String longest = "\uD83D\uDCE6" + "r".repeat(498);
        var noted = staffDetail(revisions.revise(moderator, id, review.version(id), one, longest));
        assertThat(items(noted, "revisions").getLast()).containsEntry("note", longest);
        var multiline = staffDetail(revisions.revise(moderator, id, review.version(id), List.of(change(pack, 1)),
                "Line one\nLine two"));
        assertThat(items(multiline, "revisions").getLast()).containsEntry("note", "Line one\nLine two");
    }

    // IT-39-01: h, i and IT-39-05: markup and secrecy (AC2, K6, K7, K11, Q13; @cross-30-39, @cross-33-39,
    // @cross-34-39, @cross-40-39, @cross-44-39)
    @Test
    @Tag("contract")
    @Tag("security")
    @DisplayName("IT-39-01h Staff, customer, guest and delivery views all show the current figures")
    void everyViewShowsTheCurrentFiguresAndOnlyStaffSeeTheNote() throws Exception {
        var p = revisions.revisionProducts();
        var k = api.actor("CUSTOMER");
        var d1 = dispatch.deliveryPerson();
        var order = revisions.threePackOrder(p, k);
        String id = order.id();
        int pack = revisions.lineOf(id, p.pack());
        int plain = revisions.lineOf(id, p.plain());
        revisions.ready(moderator, order, d1, false);
        String firstNote = syntheticAgreementNote();
        var reduced = revisions.revise(moderator, id, review.version(id), changes(to(pack, 2)), firstNote);
        assertThat(reduced.statusCode()).isEqualTo(200);
        var removed = revisions.revise(moderator, id, review.version(id), changes(to(plain, 0)), MARKUP);
        var last = staffDetail(removed);
        var current = to(pack, 2, plain, 0);

        // This row's own guest Order, revised once by the Admin; its cookie is older than the revision.
        var guest = review.place(null, line(p.pack(), 2), line(p.plain(), 1));
        String cookie = cancels.open(guest);
        int credential = revisions.guestCredentialVersion(guest.id());
        int guestPack = revisions.lineOf(guest.id(), p.pack());
        revisions.ready(moderator, guest, d1, false);
        var guestCurrent = to(guestPack, 1);
        var guestRevised = revisions.revise(admin, guest.id(), review.version(guest.id()), changes(guestCurrent),
                MARKUP);
        revisions.assertRevised(staffDetail(guestRevised), guest.id(), guestCurrent);

        // Literal for staff.
        revisions.assertRevised(last, id, current);
        assertThat(items(last, "revisions")).hasSize(2);
        assertThat(items(last, "revisions").getLast()).as("literal for staff").containsEntry("note", MARKUP)
                .containsEntry("actor", moderator.username());
        assertThat(revisions.revisionRows(id).getLast().note()).as("literal for staff").isEqualTo(MARKUP);
        Map<String, Object> firstChange = new LinkedHashMap<>();
        firstChange.put("line", pack);
        firstChange.put("from", 3);
        firstChange.put("to", 2);
        assertThat(items(items(last, "revisions").getFirst(), "changes")).containsExactly(firstChange);
        revisions.assertRevised(revisions.staffView(moderator, id), id, current);

        String payable = text(revisions.payable(id));
        assertThat(review.queueItem(moderator, "", id)).containsEntry("total", payable);

        var detail = checkout.detail(k, id);
        revisions.assertCustomerRevised(accountDetail(detail), id, current);
        assertThat(revisions.historyTotal(k, id)).isEqualTo(payable);

        var item = dispatch.item(d1.session(), READY, id);
        assertThat(item).containsEntry("cashToCollect", payable);
        assertThat(items(item, "lines")).extracting(l -> l.get("quantity")).containsExactly(2);
        assertThat(items(item, "lines")).extracting(l -> l.get("saleUnit"))
                .containsExactly(OrderRevisionTestApi.PACK_UNIT);

        String guestPayable = text(revisions.payable(guest.id()));
        var search = checkout.staffGuestSearch(moderator, Map.of("trackingNumber", guest.tracking()));
        assertThat(search.statusCode()).isEqualTo(200);
        assertThat(items(json(search), "items")).singleElement().satisfies(found ->
                assertThat(found).containsEntry("total", guestPayable));
        var view = revisions.customerView(guest);
        revisions.assertCustomerRevised(view, guest.id(), guestCurrent);
        assertThat(dispatch.item(d1.session(), READY, guest.id())).containsEntry("cashToCollect", guestPayable);

        // Absent for customers.
        var absent = new ArrayList<String>(List.of(firstNote, MARKUP, "onerror", moderator.username(), admin.username(),
                "revisions", "actor"));
        for (var response : List.of(reduced, removed, guestRevised)) {
            absent.add(response.headers().firstValue("X-Request-ID").orElseThrow());
        }
        var tracked = checkout.trackedOrder(cookie);
        for (var read : List.of(detail, checkout.history(k, ""), tracked, search)) {
            assertThat(read.statusCode()).as("absent for customers").isEqualTo(200);
            assertOmits(read, absent);
        }

        // Guest access is unchanged: the old cookie still reads, the same password signs in again.
        assertThat(cancels.open(guest)).as("guest access: the same password signs in again").isNotBlank();
        assertThat(revisions.guestCredentialVersion(guest.id())).as("guest access").isEqualTo(credential);
        assertThat(object(revisions.staffView(moderator, guest.id()).get("guestAccess")))
                .containsEntry("credentialVersion", credential);
    }

    // ---- IT-39-03 Review invalidation and the dispatch gate ----

    /** One change of the flagged line of an Order whose review stands where {@code label} says. */
    private record Material(String label, String state, int quantity) {}

    // IT-39-03: a, c, d, e (AC4, CASES-60, A6, D9; @cross-37-39). Each row has its own Products, because the last row
    // switches the Product's flag off.
    @Test
    @Tag("contract")
    @DisplayName("IT-39-03a Reducing a flagged line makes an approved Order pending again; the old approval is kept")
    void aMaterialChangeMakesAnApprovedOrderPendingAndKeepsTheOldApproval() throws Exception {
        var d1 = dispatch.deliveryPerson();
        for (var row : List.of(new Material("Ready, approved: 2 to 1", "ready", 1),
                new Material("Ready, approved: removed, only unflagged lines are left", "ready", 0),
                new Material("Placed, review pending: 2 to 1", "pending", 1),
                new Material("Placed, approved, flag switched off after placement: 2 to 1", "flag off", 1))) {
            var p = revisions.revisionProducts();
            var order = revisions.flaggedMixedOrder(p, api.actor("CUSTOMER"));
            String id = order.id();
            int flagged = revisions.lineOf(id, p.flagged());
            boolean ready = row.state().equals("ready");
            boolean approved = !row.state().equals("pending");
            if (ready) revisions.ready(moderator, order, d1, true);
            if (row.state().equals("flag off")) {
                revisions.approve(moderator, order);
                assertThat(api.edit(admin, p.flaggedView(), Map.of("requireValidation", false)))
                        .containsEntry("requireValidation", false);
            }
            int contents = review.contentsRevision(id);
            assertThat(revisions.staffView(moderator, id)).as(row.label())
                    .containsEntry("review", approved ? "APPROVED" : "PENDING");
            if (approved) {
                assertThat(review.findInQueue(moderator, ManualReviewTestApi.REVIEW_QUEUE, id)).as(row.label())
                        .isNull();
            }

            var shown = revisions.revised(admin, id, to(flagged, row.quantity()));
            assertThat(review.contentsRevision(id)).as(row.label()).isEqualTo(contents + 1);
            assertThat(shown).as(row.label()).containsEntry("review", "PENDING");
            assertThat(review.findInQueue(moderator, ManualReviewTestApi.REVIEW_QUEUE, id)).as(row.label())
                    .isNotNull();
            if (approved) {
                assertThat(items(shown, "reviews")).as(row.label() + ": the old approval is kept").singleElement()
                        .satisfies(entry -> assertThat(entry).containsEntry("decision", "APPROVED")
                                .containsEntry("contentsRevision", contents));
            }
            if (ready) revisions.pickupGateClosed(d1, id);

            var next = staffDetail(review.approve(moderator, id, review.version(id)));
            assertThat(next).as(row.label()).containsEntry("review", "APPROVED");
            var rows = review.reviewRows(id);
            assertThat(rows).as(row.label()).hasSize(approved ? 2 : 1);
            assertThat(rows.getLast().contentsRevision()).as(row.label()).isEqualTo(contents + 1);
            assertThat(rows.getLast().decision()).as(row.label()).isEqualTo("APPROVED");
            if (ready) dispatch.pickedUp(d1, id);
        }
    }

    // IT-39-03: b not material (AC4)
    @Test
    @Tag("contract")
    @DisplayName("IT-39-03b Reducing only an unflagged line keeps the approval; pickup needs the refreshed version")
    void aChangeToUnflaggedLinesKeepsTheApprovalAndPickupNeedsTheRefreshedVersion() throws Exception {
        var p = revisions.revisionProducts();
        var d1 = dispatch.deliveryPerson();
        var order = revisions.flaggedMixedOrder(p, api.actor("CUSTOMER"));
        String id = order.id();
        int pack = revisions.lineOf(id, p.pack());
        var ready = revisions.ready(moderator, order, d1, true);
        int contents = review.contentsRevision(id);

        var shown = revisions.revised(admin, id, to(pack, 1));
        assertThat(review.contentsRevision(id)).isEqualTo(contents);
        assertThat(shown).containsEntry("review", "APPROVED");
        assertThat(review.reviewRows(id)).hasSize(1);
        var before = revisions.written(id);
        assertError(dispatch.pickup(d1.session(), id, ready.version()), 409, "STALE_UPDATE");
        assertThat(revisions.written(id)).isEqualTo(before);
        dispatch.pickedUp(d1, id);                                                  // refreshed version: positive control
    }

    // ---- IT-39-07 Statement counts and payloads ----

    // IT-39-07: constant counts and bounded payloads (AC7; no SLA, Ticket 59 owns load)
    @Test
    @Tag("performance")
    @DisplayName("IT-39-07 statement counts are constant over lines, changes and revisions; payloads stay private")
    void statementCountsAreConstantAndPayloadsHoldNoPrivateKeys() throws Exception {
        var lineIds = new ArrayList<String>();
        for (int i = 0; i < 50; i++) lineIds.add(checkout.product("5.00"));
        var counts = new ArrayList<Long>();
        var orders = new ArrayList<ManualReviewTestApi.Placed>();
        for (int size : List.of(1, 10, 50)) {
            var placed = placeLines(lineIds.subList(0, size), 2);
            orders.add(placed);
            String id = placed.id();
            long version = review.version(id);
            counts.add(statements("revise " + size + " lines, 1 change",
                    () -> revisions.revise(moderator, id, version, List.of(change(1, 1)), syntheticAgreementNote())));
        }
        assertThat(counts).as("command statements independent of the line count").containsOnly(counts.getFirst());
        var many = orders.getLast();
        long version = review.version(many.id());
        var ten = new ArrayList<Map<String, Object>>();
        for (int line = 2; line <= 11; line++) ten.add(change(line, 1));
        long tenChanges = statements("revise 50 lines, 10 changes",
                () -> revisions.revise(moderator, many.id(), version, ten, syntheticAgreementNote()));
        assertThat(tenChanges).as("1 change versus 10 changes").isEqualTo(counts.getFirst());
        assertThat(items(revisions.staffView(moderator, many.id()), "lines")).hasSize(50);

        // Reads at 0, 1 and 5 revisions.
        var p = revisions.revisionProducts();
        var k = api.actor("CUSTOMER");
        var d1 = dispatch.deliveryPerson();
        var account = review.place(k, line(p.plain(), 7), line(p.pack(), 1));
        var guest = review.place(null, line(p.plain(), 7), line(p.pack(), 1));
        revisions.ready(moderator, account, d1, false);
        String cookie = cancels.open(guest);
        int plain = revisions.lineOf(account.id(), p.plain());
        int guestPlain = revisions.lineOf(guest.id(), p.plain());
        var staff = new ArrayList<Long>();
        var detail = new ArrayList<Long>();
        var trackedCounts = new ArrayList<Long>();
        var delivery = new ArrayList<Long>();
        int done = 0;
        for (int target : List.of(0, 1, 5)) {
            while (done < target) {
                done++;
                revisions.revised(moderator, account.id(), to(plain, 7 - done));
                revisions.revised(moderator, guest.id(), to(guestPlain, 7 - done));
            }
            staff.add(statements("staff detail, " + target + " revisions",
                    () -> checkout.staffDetail(moderator, account.id())));
            detail.add(statements("account detail, " + target + " revisions", () -> checkout.detail(k, account.id())));
            trackedCounts.add(statements("guest view, " + target + " revisions", () -> checkout.trackedOrder(cookie)));
            delivery.add(statements("delivery list, " + target + " revisions",
                    () -> dispatch.deliveryOrders(d1.session(), "?status=" + READY)));
        }
        assertThat(staff).containsOnly(staff.getFirst());
        assertThat(detail).containsOnly(detail.getFirst());
        assertThat(trackedCounts).containsOnly(trackedCounts.getFirst());
        assertThat(delivery).containsOnly(delivery.getFirst());

        // Payload bounds and privacy: no revision request id, actor or note in a customer or guest answer or refusal.
        String note = syntheticAgreementNote();
        var accepted = revisions.revise(moderator, account.id(), review.version(account.id()),
                List.of(change(plain, 1)), note);
        assertThat(accepted.statusCode()).isEqualTo(200);
        String requestId = accepted.headers().firstValue("X-Request-ID").orElseThrow();
        var customerReads = List.of(checkout.detail(k, account.id()), checkout.trackedOrder(cookie),
                checkout.history(k, ""));
        for (var read : customerReads) {
            assertThat(read.statusCode()).isEqualTo(200);
            assertThat(read.body()).doesNotContain(note).doesNotContain(requestId).doesNotContain(moderator.username());
        }
        for (var read : customerReads.subList(0, 2)) {
            assertThat(DispatchTestApi.keys(json(read))).doesNotContainAnyElementsOf(
                    OrderRevisionTestApi.CUSTOMER_FORBIDDEN_KEYS);
        }
        var refusal = checkout.detail(api.actor("CUSTOMER"), account.id());               // another customer's Order
        assertError(refusal, 404, "NOT_FOUND");
        assertThat(refusal.body()).doesNotContain(note).doesNotContain(requestId).doesNotContain(moderator.username());
        assertThat(DispatchTestApi.keys(json(refusal))).doesNotContain("actor", "note", "revisions", "changes");
    }

    // ---- IT-39-09 Notices ----

    // IT-39-09: one notice per accepted revision, on the ORDER_PLACED channels, Tracking Number only
    @Test
    @Tag("contract")
    @DisplayName("IT-39-09 every accepted revision writes one notice, sent once on the placed channels")
    void everyAcceptedRevisionWritesOneNoticeSentOnceWithTheTrackingNumberOnly() throws Exception {
        var p = revisions.revisionProducts();
        var withEmail = notifications.customer(true);
        var noEmail = notifications.customer(false);
        var account = revisions.threePackOrder(p, withEmail.actor());
        var plainAccount = revisions.threePackOrder(p, noEmail.actor());
        var guest = revisions.threePackOrder(p, null);
        notifications.drain();
        ControlledNotificationProviders.reset();

        var notes = new ArrayList<String>();
        for (var order : List.of(account, plainAccount, guest)) {
            var pack = revisions.lineOf(order.id(), p.pack());
            revisions.revised(moderator, order.id(), to(pack, 2));
        }
        revisions.revised(moderator, account.id(), to(revisions.lineOf(account.id(), p.pack()), 1));
        revisions.revisionRows(account.id()).forEach(row -> notes.add(row.note()));
        assertThat(revisions.revisionEvents(account.id())).as("two revisions, two rows").isEqualTo(2);
        assertThat(revisions.revisionEvents(plainAccount.id())).isOne();
        assertThat(revisions.revisionEvents(guest.id())).isOne();
        var created = api.database().query("SELECT created_at FROM outbox_events WHERE order_id = ?::uuid "
                + "AND event_type = ? ORDER BY created_at, id", row -> row.getObject(1, OffsetDateTime.class).toInstant(),
                account.id(), REVISED);
        assertThat(created).containsExactlyElementsOf(revisions.revisionRows(account.id()).stream()
                .map(OrderRevisionTestApi.RevisionRow::at).toList());

        notifications.runOnce(t0());
        var deliveries = notifications.eventDeliveries(account.tracking(), REVISED);
        assertThat(deliveries).hasSize(2);
        for (var delivery : deliveries) {
            assertThat(delivery).extracting(NotificationTestApi.Delivery::channel).containsExactly("SMS", "EMAIL");
            assertThat(delivery).extracting(NotificationTestApi.Delivery::state).containsOnly("SENT");
        }
        assertThat(notifications.eventDeliveries(plainAccount.tracking(), REVISED)).singleElement()
                .satisfies(delivery -> assertThat(delivery).extracting(NotificationTestApi.Delivery::channel)
                        .containsExactly("SMS"));
        assertThat(notifications.eventDeliveries(guest.tracking(), REVISED)).singleElement()
                .satisfies(delivery -> assertThat(delivery).extracting(NotificationTestApi.Delivery::channel)
                        .containsExactly("SMS"));

        String tn = account.tracking();
        var sms = deliveries.getFirst().get(0);
        var email = deliveries.getFirst().get(1);
        String smsText = MessageFormat.format(MESSAGES.getString("notification.ORDER_REVISED.sms"), tn);
        assertThat(ControlledNotificationProviders.calls(sms.dedupeKey())).singleElement().satisfies(call -> {
            assertThat(call.recipient()).isEqualTo(api.database().single(
                    "SELECT mobile FROM orders WHERE id = ?::uuid", String.class, account.id()));
            assertThat(call.text()).isEqualTo(smsText);
        });
        assertThat(ControlledNotificationProviders.calls(email.dedupeKey())).singleElement().satisfies(call -> {
            assertThat(call.recipient()).isEqualTo(withEmail.email());
            assertThat(call.subject()).isEqualTo(
                    MessageFormat.format(MESSAGES.getString("notification.ORDER_REVISED.email.subject"), tn));
            assertThat(call.text()).isEqualTo(
                    MessageFormat.format(MESSAGES.getString("notification.ORDER_REVISED.email.body"), tn));
        });
        assertThat(ControlledNotificationProviders.calls()).noneMatch(call -> call.text().contains("Tk")
                || call.text().contains(moderator.username()) || notes.stream().anyMatch(call.text()::contains)
                || call.text().contains("Synthetic revision"));
        notifications.runOnce(t0());
        assertThat(ControlledNotificationProviders.calls(sms.dedupeKey())).as("sent once").hasSize(1);
        NotificationTestApi.message(notifications.staffMessages(moderator, account.id()), REVISED, "SMS", 1);
        NotificationTestApi.message(notifications.staffMessages(moderator, account.id()), REVISED, "SMS", 2);

        // Rejected send: the revision stays.
        var rejected = revisions.threePackOrder(p, noEmail.actor());
        notifications.drain();
        ControlledNotificationProviders.reset();
        revisions.revised(moderator, rejected.id(), to(revisions.lineOf(rejected.id(), p.pack()), 2));
        Instant revisedAt = api.database().single("SELECT created_at FROM outbox_events WHERE order_id = ?::uuid "
                + "AND event_type = ?", OffsetDateTime.class, rejected.id(), REVISED).toInstant();
        Instant now = revisedAt.plus(Duration.ofMinutes(30));
        assertThat(api.application().bean(NotificationSignals.class).backlog(now, now).queued())
                .as("rejected send").isEqualTo(Duration.between(revisedAt, now));
        ControlledNotificationProviders.script("SMS", ControlledNotificationProviders.REJECT);
        notifications.runOnce(t0());
        assertThat(notifications.delivery(rejected.tracking(), REVISED, "SMS").state()).as("rejected send")
                .isEqualTo("FAILED");
        assertThat(revisions.revisionRows(rejected.id())).as("rejected send").hasSize(1);
        assertThat(notifications.listed(moderator, rejected.tracking())).as("listed in Failed messages").isTrue();
        assertThat(NotificationTestApi.message(notifications.staffMessages(moderator, rejected.id()), REVISED, "SMS"))
                .containsEntry("status", "FAILED");
        for (String group : List.of("liveness", "readiness")) {
            var probe = api.application().send("GET", "/actuator/health/" + group, Map.of(), null);
            assertThat(probe.statusCode()).as(group).isEqualTo(200);
            assertThat(json(probe)).as(group).isEqualTo(Map.of("status", "UP"));
        }
    }

    // IT-39-09: MESSAGE_FACTS amount (D17, K12)
    @Test
    @Tag("contract")
    @DisplayName("IT-39-09 the out-for-delivery text asks for the revised amount; a pending placed notice keeps the original")
    void theOutForDeliveryNoticeAsksForTheRevisedPayableAndThePlacedNoticeKeepsTheOriginal() throws Exception {
        var p = revisions.revisionProducts();
        var d1 = dispatch.deliveryPerson();
        var k = notifications.customer(true);

        // (a) revised, ready, picked up: the revised payable.
        var revised = revisions.threePackOrder(p, k.actor());
        notifications.drain();
        ControlledNotificationProviders.reset();
        revisions.revised(moderator, revised.id(), to(revisions.lineOf(revised.id(), p.pack()), 2));
        revisions.ready(moderator, revised, d1, false);
        dispatch.pickedUp(d1, revised.id());
        notifications.runOnce(t0());
        String payable = text(revisions.payable(revised.id()));
        String original = original(revised.id());
        assertThat(payable).isNotEqualTo(original);
        var out = notifications.delivery(revised.tracking(), "ORDER_OUT_FOR_DELIVERY", "SMS");
        assertThat(ControlledNotificationProviders.calls(out.dedupeKey())).singleElement().satisfies(call ->
                assertThat(call.text()).isEqualTo("Medi Wish: your order " + revised.tracking()
                        + " is out for delivery. Please keep Tk " + payable + " ready in cash."));

        // (b) the placed notice is still pending when the Order is revised: it keeps original_total.
        notifications.drain();
        ControlledNotificationProviders.reset();
        var pending = revisions.threePackOrder(p, k.actor());
        revisions.revised(moderator, pending.id(), to(revisions.lineOf(pending.id(), p.pack()), 2));
        notifications.runOnce(t0());
        var placed = notifications.delivery(pending.tracking(), "ORDER_PLACED", "SMS");
        assertThat(ControlledNotificationProviders.calls(placed.dedupeKey())).singleElement().satisfies(call ->
                assertThat(call.text()).contains("Total Tk " + original(pending.id()) + ",")
                        .doesNotContain("Tk " + text(revisions.payable(pending.id()))));

        // (c) an unrevised Order's out-for-delivery text is unchanged.
        notifications.drain();
        ControlledNotificationProviders.reset();
        var control = revisions.threePackOrder(p, k.actor());
        revisions.ready(moderator, control, d1, false);
        dispatch.pickedUp(d1, control.id());
        notifications.runOnce(t0());
        var controlOut = notifications.delivery(control.tracking(), "ORDER_OUT_FOR_DELIVERY", "SMS");
        assertThat(ControlledNotificationProviders.calls(controlOut.dedupeKey())).singleElement().satisfies(call ->
                assertThat(call.text()).isEqualTo("Medi Wish: your order " + control.tracking()
                        + " is out for delivery. Please keep Tk " + original(control.id()) + " ready in cash."));
    }

    // IT-39-05: logs (D19)
    @Test
    @Tag("security")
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

    // ---- Helpers ----

    /** The Order's {@code original_total} as text. */
    private String original(String orderId) throws Exception {
        return api.database().single("SELECT original_total::text FROM orders WHERE id = ?::uuid", String.class,
                orderId);
    }

    /** A guest Order of one line per Product id, {@code quantity} each. */
    @SuppressWarnings("unchecked")
    private ManualReviewTestApi.Placed placeLines(List<String> productIds, int quantity) throws Exception {
        var lines = new ArrayList<Map<String, Object>>();
        for (String productId : productIds) lines.add(line(productId, quantity));
        return review.place(null, lines.toArray(new Map[0]));
    }

    /** Statements prepared while one request is answered {@code 200}. */
    private long statements(String label, Callable<HttpResponse<String>> request) throws Exception {
        Statistics statistics = api.application().bean(EntityManagerFactory.class).unwrap(SessionFactory.class)
                .getStatistics();
        statistics.setStatisticsEnabled(true);
        statistics.clear();
        var response = request.call();
        assertThat(response.statusCode()).as(label).isEqualTo(200);
        long count = statistics.getPrepareStatementCount();
        assertThat(count).as("%s: statistics measured this request", label).isPositive();
        return count;
    }

    private static Map<String, Object> withoutRequestId(HttpResponse<String> response) {
        var body = new HashMap<>(json(response));
        body.remove("requestId");
        return body;
    }
}
