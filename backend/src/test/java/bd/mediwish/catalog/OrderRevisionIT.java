package bd.mediwish.catalog;

import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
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
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Locale;
import java.util.ResourceBundle;
import java.util.concurrent.Callable;

import bd.mediwish.notification.NotificationSignals;

import static bd.mediwish.catalog.CancellationTestApi.CANCELLED;
import static bd.mediwish.catalog.CancellationTestApi.CONFIRMED;
import static bd.mediwish.catalog.CancellationTestApi.PLACED;
import static bd.mediwish.catalog.CancellationTestApi.REASON;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.DELIVERED;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.FAILED;
import static bd.mediwish.catalog.DeliveryOutcomeTestApi.RETURNED;
import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.DispatchTestApi.OUT;
import static bd.mediwish.catalog.DispatchTestApi.READY;
import static bd.mediwish.catalog.NotificationTestApi.t0;
import static bd.mediwish.catalog.OrderRevisionTestApi.accountDetail;
import static bd.mediwish.catalog.OrderRevisionTestApi.change;
import static bd.mediwish.catalog.OrderRevisionTestApi.changes;
import static bd.mediwish.catalog.OrderRevisionTestApi.staffDetail;
import static bd.mediwish.catalog.OrderRevisionTestApi.syntheticAgreementNote;
import static bd.mediwish.catalog.OrderRevisionTestApi.text;
import static bd.mediwish.catalog.OrderRevisionTestApi.to;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 39 IT-39-01 (contract), IT-39-02 (I1), IT-39-03 (review invalidation and the dispatch gate), IT-39-07
 * (statement counts and payloads), IT-39-09 (notices) and IT-39-10 (the empty Order) on real PostgreSQL with Orders
 * placed over HTTP. Expected figures come from the accepted {@code order_lines} snapshot (the oracle in
 * {@link OrderRevisionTestApi}), never from production code or current prices. Every refusal is single-cause, writes
 * nothing and is paired with an accepted command. Each test seeds its own Products in a fresh Category and its own
 * actors, so a test never depends on another. The implementation does not exist when these are written: the tests are
 * red until Ticket 39 lands.
 */
@Tag("integration")
@Tag("contract")
@DisplayName("IT-39 order revision contract (@cross-26-39, @cross-30-39, @cross-33-39, @cross-34-39, @cross-37-39, "
        + "@cross-38-39, @cross-40-39, @cross-41-39, @cross-42-39, @cross-44-39, @cross-52-39, @cross-53-39)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class OrderRevisionIT {
    private static final String REVISED = "ORDER_REVISED";
    private static final ResourceBundle MESSAGES = ResourceBundle.getBundle("messages", Locale.ROOT);

    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private DeliveryOutcomeTestApi outcomes;
    private CodCollectionTestApi collections;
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
        outcomes = new DeliveryOutcomeTestApi(dispatch);
        collections = new CodCollectionTestApi(outcomes);
        cancels = new CancellationTestApi(outcomes);
        revisions = new OrderRevisionTestApi(cancels);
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

    // ---- U-T1 (database half): the seeder and the fingerprint rule ----

    // U-T1: revisionProducts() end state, a fresh Category per call, and moneyFingerprint across one revision
    @Test
    @DisplayName("U-T1 the seeder's end state and the money fingerprint across one revision")
    void theSeederAndTheFingerprintHoldTheirEndStates() throws Exception {
        var first = revisions.revisionProducts();
        var second = revisions.revisionProducts();
        assertThat(first.categoryId()).isNotEqualTo(second.categoryId());
        var pack = PublicCatalogIT.priceRoute(api, first.pack());
        assertThat(String.valueOf(pack.get("sellingPrice"))).isEqualTo("30.00");
        assertThat(String.valueOf(pack.get("price"))).isEqualTo("27.00");
        assertThat(first.packView()).containsEntry("saleUnit", OrderRevisionTestApi.PACK_UNIT)
                .containsEntry("requireValidation", false).containsEntry("active", true);
        assertThat(first.flaggedView()).containsEntry("saleUnit", OrderRevisionTestApi.FLAGGED_UNIT)
                .containsEntry("requireValidation", true).containsEntry("active", true);
        assertThat(first.plainView()).containsEntry("requireValidation", false).containsEntry("active", true);
        assertThat(PublicCatalogIT.priceRoute(api, first.plain()).get("discount")).isNull();
        assertThat(PublicCatalogIT.priceRoute(api, second.pack()).get("price")).isEqualTo("27.00");

        var order = revisions.threePackOrder(first, api.actor("CUSTOMER"));
        int packLine = revisions.lineOf(order.id(), first.pack());
        var accepted = revisions.accepted(order.id());
        assertThat(accepted).extracting(OrderRevisionTestApi.Accepted::unitPrice)
                .contains(OrderRevisionTestApi.PACK_UNIT_PRICE, OrderRevisionTestApi.PLAIN_UNIT_PRICE);
        assertThat(accepted.get(packLine - 1).unitSaving()).isEqualByComparingTo(OrderRevisionTestApi.PACK_UNIT_SAVING);
        var fingerprint = review.moneyFingerprint(order.id());
        revisions.revisedOrder(moderator, order, to(packLine, 2));
        assertThat(review.moneyFingerprint(order.id())).isEqualTo(fingerprint);
    }

    // ---- IT-39-01 Contract: the command and its effects ----

    // IT-39-01: a reduce (AC1, AC2)
    @Test
    @DisplayName("IT-39-01a Moderator reduces a pack: current figures follow the accepted snapshot")
    void aModeratorReducesAPackAndTheRecordHoldsTheNewFigures() throws Exception {
        var p = revisions.revisionProducts();
        var k = api.actor("CUSTOMER");
        var order = revisions.threePackOrder(p, k);
        String id = order.id();
        int pack = revisions.lineOf(id, p.pack());
        var fingerprint = review.moneyFingerprint(id);
        long version = review.version(id);
        int contents = review.contentsRevision(id);
        var statuses = review.statusChanges(id);
        var lines = revisions.accepted(id);
        String note = syntheticAgreementNote();

        var sent = Instant.now();
        var response = revisions.revise(moderator, id, version, changes(to(pack, 2)), note);
        var answered = Instant.now();
        var shown = staffDetail(response);
        assertThat(shown).containsEntry("version", (int) version + 1).containsEntry("revision", 2)
                .containsEntry("status", PLACED);
        revisions.assertRevised(shown, id, to(pack, 2));
        var expected = revisions.expected(id, to(pack, 2));
        assertThat(expected.total()).isLessThan(new BigDecimal(text(revisions.expected(id, Map.of()).total())));

        var rows = revisions.revisionRows(id);
        assertThat(rows).hasSize(1);
        var row = rows.getFirst();
        assertThat(row.number()).isEqualTo(2);
        assertThat(row.orderVersion()).isEqualTo(version + 1);
        assertThat(row.note()).isEqualTo(note);
        assertThat(row.actor()).isEqualTo(moderator.username());
        assertThat(row.requestId()).isEqualTo(response.headers().firstValue("X-Request-ID").orElseThrow());
        assertThat(row.at()).isBetween(sent.minusSeconds(1), answered.plusSeconds(1))
                .isEqualTo(Instant.parse((String) items(shown, "revisions").getFirst().get("at")));
        assertThat(row.items()).isEqualByComparingTo(expected.items());
        assertThat(row.saving()).isEqualByComparingTo(expected.saving());
        assertThat(row.total()).isEqualByComparingTo(expected.total());
        assertThat(row.fee()).as("delivery fee kept").isEqualByComparingTo(expected.fee());
        var wanted = new ArrayList<String>();
        for (var line : lines) {
            int quantity = line.line() == pack ? 2 : line.quantity();
            wanted.add(line.line() + ":" + line.quantity() + ">" + quantity + "="
                    + text(line.unitPrice().multiply(BigDecimal.valueOf(quantity))));
        }
        assertThat(row.lines()).containsExactlyElementsOf(wanted);
        assertThat(revisions.revisionNumber(id)).isEqualTo(2);
        assertThat(revisions.payable(id)).isEqualByComparingTo(expected.total());
        assertThat(review.moneyFingerprint(id)).as("accepted fingerprint").isEqualTo(fingerprint);
        assertThat(review.contentsRevision(id)).as("unflagged: contents revision").isEqualTo(contents);
        assertThat(review.statusChanges(id)).as("no status row").isEqualTo(statuses);
        assertThat(revisions.revisionEvents(id)).isOne();
        assertThat(review.outboxEvents(id)).contains(REVISED);
        assertThat(revisions.accepted(id)).as("accepted lines").isEqualTo(lines);
    }

    // IT-39-01: b remove (AC1)
    @Test
    @DisplayName("IT-39-01b Admin removes a line of a Confirmed Order: it stays in the original lines")
    void anAdminRemovesALineOfAConfirmedOrder() throws Exception {
        var p = revisions.revisionProducts();
        var order = revisions.threePackOrder(p, api.actor("CUSTOMER"));
        String id = order.id();
        revisions.confirm(moderator, order);
        int plain = revisions.lineOf(id, p.plain());
        var lineRows = dispatch.lineRows(id);
        var shown = revisions.revised(admin, id, to(plain, 0));
        assertThat(shown).containsEntry("status", CONFIRMED);
        revisions.assertRevised(shown, id, to(plain, 0));
        var removed = items(shown, "lines").stream().filter(l -> l.get("line").equals(plain)).findFirst()
                .orElseThrow();
        assertThat(removed).containsEntry("quantity", 0).containsEntry("originalQuantity", 1)
                .containsEntry("lineTotal", "0.00").containsEntry("originalLineTotal", "12.50");
        assertThat(items(shown, "lines")).hasSize(2);
        assertThat(dispatch.lineRows(id)).as("order_lines unchanged").isEqualTo(lineRows);
        assertThat(revisions.revisionRows(id).getFirst().lines()).contains(plain + ":1>0=0.00");
    }

    // IT-39-01: c multi-line (AC1)
    @Test
    @DisplayName("IT-39-01c One command reduces two lines: one record, one version bump, one notice")
    void oneCommandReducesTwoLinesWithOneRecordOneVersionAndOneNotice() throws Exception {
        var p = revisions.revisionProducts();
        var order = revisions.threePackOrder(p, api.actor("CUSTOMER"));
        String id = order.id();
        int pack = revisions.lineOf(id, p.pack());
        int plain = revisions.lineOf(id, p.plain());
        long version = review.version(id);
        var shown = revisions.revised(moderator, id, to(pack, 2, plain, 0));
        revisions.assertRevised(shown, id, to(pack, 2, plain, 0));
        assertThat(review.version(id)).isEqualTo(version + 1);
        assertThat(revisions.revisionRows(id)).hasSize(1);
        assertThat(revisions.revisionRows(id).getFirst().lines()).hasSize(2);
        assertThat(items(items(shown, "revisions").getFirst(), "changes")).hasSize(2);
        assertThat(revisions.revisionEvents(id)).isOne();
    }

    // IT-39-01: d each revisable status (AC1)
    @Test
    @DisplayName("IT-39-01d Placed, Confirmed and Ready (assigned) Orders are revisable; Ready keeps its assignee")
    void placedConfirmedAndReadyOrdersAreRevisableAndReadyKeepsItsAssignee() throws Exception {
        var p = revisions.revisionProducts();
        var k = api.actor("CUSTOMER");
        var d1 = dispatch.deliveryPerson();
        var placed = revisions.threePackOrder(p, k);
        var confirmed = revisions.threePackOrder(p, k);
        revisions.confirm(moderator, confirmed);
        var ready = revisions.threePackOrder(p, k);
        var readyOrder = revisions.ready(moderator, ready, d1, false);
        var assignments = dispatch.assignmentRows(ready.id());

        for (var order : List.of(placed, confirmed, ready)) {
            String status = cancels.storedStatus(order.id());
            int pack = revisions.lineOf(order.id(), p.pack());
            var shown = revisions.revised(moderator, order.id(), to(pack, 2));
            assertThat(shown).containsEntry("status", status);
            revisions.assertRevised(shown, order.id(), to(pack, 2));
        }
        assertThat(cancels.storedStatus(ready.id())).isEqualTo(READY);
        assertThat(dispatch.assignee(ready.id())).isEqualTo(d1.username());
        assertThat(dispatch.assignmentRows(ready.id())).as("assignment rows unchanged").isEqualTo(assignments);
        assertThat(review.version(ready.id())).isEqualTo(readyOrder.version() + 1);
        assertThat(object(revisions.staffView(moderator, ready.id()).get("deliveryPerson")))
                .containsEntry("username", d1.username()).containsEntry("eligible", true);
    }

    // IT-39-01: e after dispatch and terminal statuses are refused with 409 (AC1, K4)
    @Test
    @DisplayName("IT-39-01e Out, Failed, Delivered, Returned and Cancelled Orders are not revisable")
    void orderPastDispatchOrTerminalCannotBeRevised() throws Exception {
        var k = api.actor("CUSTOMER");
        var d1 = dispatch.deliveryPerson();
        var p = revisions.revisionProducts();
        var orders = new LinkedHashMap<String, ManualReviewTestApi.Placed>();
        for (String status : List.of(OUT, FAILED, DELIVERED, RETURNED)) {
            orders.put(status, revisions.threePackIn(status, p, k, moderator, d1));
        }
        var byStaff = revisions.threePackOrder(p, k);
        assertThat(cancels.staffCancel(moderator, byStaff.id(), review.version(byStaff.id()), REASON).statusCode())
                .isEqualTo(200);
        orders.put("CANCELLED by staff", byStaff);
        var byCustomer = revisions.threePackOrder(p, k);
        assertThat(cancels.selfCancel(byCustomer).statusCode()).isEqualTo(200);
        orders.put("CANCELLED by the customer", byCustomer);
        var byRejection = revisions.flaggedMixedOrder(p, k);
        assertThat(review.reject(moderator, byRejection.id(), review.version(byRejection.id()),
                "Synthetic rejection reason.").statusCode()).isEqualTo(200);
        orders.put("CANCELLED by rejection", byRejection);

        // One cause each: pack to 1 is a valid reduction on every build, refused for the status alone.
        for (var entry : orders.entrySet()) {
            String id = entry.getValue().id();
            assertThat(cancels.storedStatus(id)).as(entry.getKey()).isIn(OUT, FAILED, DELIVERED, RETURNED, CANCELLED);
            Integer dispatched = dispatch.dispatchedRevision(id);
            long version = review.version(id);
            revisions.refused(moderator, id, OrderRevisionTestApi.body(version,
                    List.of(change(revisions.lineOf(id, p.pack()), 1)), syntheticAgreementNote()), 409, "STALE_UPDATE");
            assertThat(dispatch.dispatchedRevision(id)).as(entry.getKey()).isEqualTo(dispatched);
            assertThat(revisions.revisionRows(id)).as(entry.getKey()).isEmpty();
        }
        // Positive control: a Ready Order is revisable.
        var ready = revisions.ready(moderator, revisions.threePackOrder(p, k), d1, false);
        revisions.revised(moderator, ready.id(), to(revisions.lineOf(ready.id(), p.pack()), 2));
    }

    // IT-39-01: f stale version (D3: version before content; the controller parses first)
    @Test
    @DisplayName("IT-39-01f A stale version is refused before the content is read; a typed fault is a 400")
    void aStaleVersionIsRefusedBeforeTheContentAndBadTypesAreRefusedFirst() throws Exception {
        var p = revisions.revisionProducts();
        var order = revisions.threePackOrder(p, api.actor("CUSTOMER"));
        String id = order.id();
        int pack = revisions.lineOf(id, p.pack());
        revisions.confirm(moderator, order);
        long stale = review.version(id) - 1;
        String note = syntheticAgreementNote();

        revisions.refused(moderator, id, OrderRevisionTestApi.body(stale, List.of(change(pack, 2)), note), 409,
                "STALE_UPDATE");
        revisions.refused(moderator, id, OrderRevisionTestApi.body(stale, List.of(change(pack, 4)), note), 409,
                "STALE_UPDATE");
        revisions.refused(moderator, id, OrderRevisionTestApi.body(stale, List.of(change(pack, "2")), note), 400,
                "INVALID_REQUEST");
        var shown = revisions.revised(moderator, id, to(pack, 2));
        revisions.assertRevised(shown, id, to(pack, 2));
    }

    // IT-39-01: g refused edits (AC1)
    @Test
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
        var bad = new ArrayList<List<Map<String, Object>>>();
        bad.add(List.of(change(pack, 4)));                                          // increase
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
        bad.add(List.of(priced));                                                   // a unitPrice key (IT-39-05 has the matrix)
        bad.add(List.of());                                                         // no change at all
        for (var changes : bad) revisions.refusedNow(moderator, id, changes, 400, "INVALID_REQUEST");

        // Positive control, then an already-removed line.
        var shown = revisions.revised(moderator, id, to(plain, 0));
        revisions.assertRevised(shown, id, to(plain, 0));
        revisions.refusedNow(moderator, id, List.of(change(plain, 0), change(pack, 2)), 400, "INVALID_REQUEST");
        assertThat(revisions.revisionRows(id)).hasSize(1);
    }

    // IT-39-01: h views (AC2, K6, K7, K11)
    @Test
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
        revisions.revised(moderator, id, to(pack, 2));
        String note = syntheticAgreementNote();
        var last = staffDetail(revisions.revise(moderator, id, review.version(id), changes(to(plain, 0)), note));
        var current = to(pack, 2, plain, 0);
        revisions.assertRevised(last, id, current);
        assertThat(items(last, "revisions")).hasSize(2);
        assertThat(items(last, "revisions").getLast()).containsEntry("note", note)
                .containsEntry("actor", moderator.username());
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
        assertThat(detail.body()).doesNotContain(note).doesNotContain(moderator.username());
        assertThat(revisions.historyTotal(k, id)).isEqualTo(payable);

        var item = dispatch.item(d1.session(), READY, id);
        assertThat(item).containsEntry("cashToCollect", payable);
        assertThat(items(item, "lines")).extracting(l -> l.get("quantity")).containsExactly(2);
        assertThat(items(item, "lines")).extracting(l -> l.get("saleUnit"))
                .containsExactly(OrderRevisionTestApi.PACK_UNIT);

        // This row's own guest Order, revised once.
        var guest = review.place(null, line(p.pack(), 2), line(p.plain(), 1));
        int guestPack = revisions.lineOf(guest.id(), p.pack());
        revisions.ready(moderator, guest, d1, false);
        var guestCurrent = to(guestPack, 1);
        revisions.assertRevised(revisions.revised(moderator, guest.id(), guestCurrent), guest.id(), guestCurrent);
        String guestPayable = text(revisions.payable(guest.id()));
        var search = checkout.staffGuestSearch(moderator, Map.of("trackingNumber", guest.tracking()));
        assertThat(search.statusCode()).isEqualTo(200);
        assertThat(items(json(search), "items")).singleElement().satisfies(found ->
                assertThat(found).containsEntry("total", guestPayable));
        var view = revisions.customerView(guest);
        revisions.assertCustomerRevised(view, guest.id(), guestCurrent);
        assertThat(dispatch.item(d1.session(), READY, guest.id())).containsEntry("cashToCollect", guestPayable);
    }

    // IT-39-01: i guest access unchanged (Q13)
    @Test
    @DisplayName("IT-39-01i A revision leaves the guest password and access unchanged")
    void aRevisionLeavesTheGuestPasswordAndAccessUnchanged() throws Exception {
        var p = revisions.revisionProducts();
        var guest = revisions.threePackOrder(p, null);
        String id = guest.id();
        int credential = revisions.guestCredentialVersion(id);
        assertThat(cancels.open(guest)).isNotBlank();
        revisions.revised(moderator, id, to(revisions.lineOf(id, p.pack()), 2));
        assertThat(cancels.open(guest)).as("the same password signs in again").isNotBlank();
        assertThat(revisions.guestCredentialVersion(id)).isEqualTo(credential);
        assertThat(object(revisions.staffView(moderator, id).get("guestAccess")))
                .containsEntry("credentialVersion", credential);
        assertThat(revisions.customerView(guest)).containsEntry("status", PLACED);
    }

    // IT-39-01: j cap (D12, K17)
    @Test
    @DisplayName("IT-39-01j The twentieth revision succeeds and the twenty-first is refused")
    void anOrderHoldsAtMostTwentyRevisions() throws Exception {
        var p = revisions.revisionProducts();
        var order = review.place(api.actor("CUSTOMER"), line(p.plain(), 21), line(p.pack(), 1));
        String id = order.id();
        int plain = revisions.lineOf(id, p.plain());
        Map<String, Object> shown = null;
        for (int quantity = 20; quantity >= 1; quantity--) {
            shown = revisions.revised(moderator, id, to(plain, quantity));
        }
        assertThat(revisions.revisionNumber(id)).isEqualTo(21);
        assertThat(items(shown, "revisions")).hasSize(20);
        revisions.refusedNow(moderator, id, List.of(change(plain, 0)), 409, "STALE_UPDATE");
        assertThat(revisions.revisionRows(id)).hasSize(20);
        assertThat(revisions.revisionEvents(id)).isEqualTo(20);
        assertThat(revisions.staffView(moderator, id)).containsEntry("revision", 21);
    }

    // ---- IT-39-02 I1: three packs to two, replay, then one ----

    // IT-39-02: I1 (AC1, AC2, AC5; AC3 adapted to COD)
    @Test
    @Tag("regression")
    @DisplayName("IT-39-02 I1 three packs to two, replay refused, then one, collected once at the revised payable")
    void threePacksToTwoThenOneAreChainedAndCollectedOnceAtTheLatestPayable() throws Exception {
        var p = revisions.revisionProducts();
        var k = notifications.customer(true).actor();
        var d1 = dispatch.deliveryPerson();
        var order = revisions.threePackOrder(p, k);
        String id = order.id();
        int pack = revisions.lineOf(id, p.pack());
        revisions.confirm(moderator, order);
        var accepted = review.moneyFingerprint(id);
        long v = review.version(id);

        String note = syntheticAgreementNote();
        var request = OrderRevisionTestApi.body(v, List.of(change(pack, 2)), note);
        var first = staffDetail(revisions.revise(moderator, id, request));
        assertThat(first).containsEntry("version", (int) v + 1);
        revisions.assertRevised(first, id, to(pack, 2));
        var oneTotal = revisions.expected(id, to(pack, 2));
        assertThat(oneTotal.items()).isEqualByComparingTo(
                OrderRevisionTestApi.PACK_UNIT_PRICE.multiply(BigDecimal.TWO).add(OrderRevisionTestApi.PLAIN_UNIT_PRICE));

        // Replay after a lost response: the same request is stale (request ids are server-made; no idempotency
        // key, D11).
        var afterFirst = revisions.written(id);
        assertError(revisions.revise(moderator, id, request), 409, "STALE_UPDATE");
        assertThat(revisions.revisionRows(id)).hasSize(1);
        assertThat(revisions.revisionEvents(id)).isOne();
        assertThat(review.version(id)).isEqualTo(v + 1);
        assertThat(revisions.written(id)).isEqualTo(afterFirst);

        // The second reduction at the new version.
        var second = revisions.revised(moderator, id, to(pack, 1));
        revisions.assertRevised(second, id, to(pack, 1));
        var rows = revisions.revisionRows(id);
        assertThat(rows).extracting(OrderRevisionTestApi.RevisionRow::number).containsExactly(2, 3);
        assertThat(rows.get(0).lines()).contains(pack + ":3>2=54.00");
        assertThat(rows.get(1).lines()).contains(pack + ":2>1=27.00");
        assertThat(revisions.acceptedQuantities(id)).as("original lines survive").containsEntry(pack, 3);
        assertThat(revisions.payable(id)).isEqualByComparingTo(revisions.expected(id, to(pack, 1)).total());
        assertThat(review.moneyFingerprint(id)).isEqualTo(accepted);

        dispatch.markReady(order, moderator, d1);
        assertThat(review.moneyFingerprint(id)).as("just before pickup").isEqualTo(accepted);
        dispatch.pickedUp(d1, id);
        String payable = text(revisions.payable(id));
        var out = dispatch.item(d1.session(), OUT, id);
        assertThat(out).containsEntry("cashToCollect", payable);
        assertThat(items(out, "lines")).extracting(l -> l.get("quantity")).containsExactly(1, 1);
        assertThat(outcomes.delivered(d1.session(), id, review.version(id)).statusCode()).isEqualTo(200);

        var recorded = collections.recordCollection(moderator, id, review.version(id), revisions.payable(id),
                collections.deliveredMinute(id), null);
        var paid = staffDetail(recorded);
        var payment = CodCollectionTestApi.expectPayment(paid);
        assertThat(payment).containsEntry("state", "COLLECTED").containsEntry("collected", payable)
                .containsEntry("excess", "0.00").containsEntry("payable", payable);
        assertThat(collections.activeRows(id)).singleElement().satisfies(row ->
                assertThat(row.amount()).isEqualTo(payable));
        assertThat(review.moneyFingerprint(id)).as("collection adds no refund or payment row")
                .filteredOn(row -> !row.startsWith("cod_collections|"))
                .isEqualTo(accepted.stream().filter(row -> !row.startsWith("cod_collections|")).toList());

        // Restart: both revisions, notes, actors and the original lines read back identical.
        var before = revisions.staffView(moderator, id);
        var rowsBefore = revisions.revisionRows(id);
        api.restart(TODAY);
        var after = revisions.staffView(moderator, id);
        assertThat(after.get("revisions")).isEqualTo(before.get("revisions"));
        assertThat(after.get("lines")).isEqualTo(before.get("lines"));
        assertThat(revisions.revisionRows(id)).isEqualTo(rowsBefore);
        assertThat(revisions.revisionNumber(id)).isEqualTo(3);
        assertThat(rowsBefore).allSatisfy(row -> assertThat(row.lines()).hasSize(2));
    }

    // ---- IT-39-03 Review invalidation and the dispatch gate ----

    // IT-39-03: a material change (AC4, CASES-60)
    @Test
    @DisplayName("IT-39-03a Reducing a flagged line makes an approved Order pending again; the old approval is kept")
    void aMaterialChangeMakesAnApprovedOrderPendingAndKeepsTheOldApproval() throws Exception {
        var p = revisions.revisionProducts();
        var d1 = dispatch.deliveryPerson();
        var order = revisions.flaggedMixedOrder(p, api.actor("CUSTOMER"));
        String id = order.id();
        int flagged = revisions.lineOf(id, p.flagged());
        revisions.ready(moderator, order, d1, true);
        int contents = review.contentsRevision(id);
        assertThat(revisions.staffView(moderator, id)).containsEntry("review", "APPROVED");
        assertThat(review.findInQueue(moderator, ManualReviewTestApi.REVIEW_QUEUE, id)).isNull();

        var shown = revisions.revised(admin, id, to(flagged, 1));
        assertThat(review.contentsRevision(id)).isEqualTo(contents + 1);
        assertThat(shown).containsEntry("review", "PENDING");
        assertThat(review.findInQueue(moderator, ManualReviewTestApi.REVIEW_QUEUE, id)).isNotNull();
        assertThat(items(shown, "reviews")).hasSize(1);
        assertThat(items(shown, "reviews").getFirst()).containsEntry("decision", "APPROVED")
                .containsEntry("contentsRevision", contents);

        var approved = staffDetail(review.approve(moderator, id, review.version(id)));
        assertThat(approved).containsEntry("review", "APPROVED");
        var rows = review.reviewRows(id);
        assertThat(rows).hasSize(2);
        assertThat(rows.getLast().contentsRevision()).isEqualTo(contents + 1);
        assertThat(rows.getLast().decision()).isEqualTo("APPROVED");
    }

    // IT-39-03: b not material (AC4)
    @Test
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

    // IT-39-03: c removing every flagged line (A6, D9)
    @Test
    @DisplayName("IT-39-03c Removing every flagged line still needs review; pickup waits for re-approval")
    void removingEveryFlaggedLineIsMaterial() throws Exception {
        var p = revisions.revisionProducts();
        var d1 = dispatch.deliveryPerson();
        var order = revisions.flaggedMixedOrder(p, api.actor("CUSTOMER"));
        String id = order.id();
        int flagged = revisions.lineOf(id, p.flagged());
        revisions.ready(moderator, order, d1, true);
        int contents = review.contentsRevision(id);

        var shown = revisions.revised(admin, id, to(flagged, 0));
        assertThat(shown).containsEntry("review", "PENDING");
        assertThat(review.contentsRevision(id)).isEqualTo(contents + 1);
        revisions.pickupGateClosed(d1, id);
        assertThat(review.approve(moderator, id, review.version(id)).statusCode()).isEqualTo(200);
        assertThat(review.reviewRows(id)).as("history keeps the old approval").hasSize(2);
        dispatch.pickedUp(d1, id);
    }

    // IT-39-03: d a pending review stays pending
    @Test
    @DisplayName("IT-39-03d A pending review stays pending and the new approval carries the new contents revision")
    void aPendingReviewStaysPendingAndTheNextApprovalCoversTheNewContents() throws Exception {
        var p = revisions.revisionProducts();
        var order = revisions.flaggedMixedOrder(p, api.actor("CUSTOMER"));
        String id = order.id();
        int flagged = revisions.lineOf(id, p.flagged());
        int contents = review.contentsRevision(id);
        assertThat(revisions.staffView(moderator, id)).containsEntry("review", "PENDING");

        var shown = revisions.revised(moderator, id, to(flagged, 1));
        assertThat(shown).containsEntry("review", "PENDING");
        assertThat(review.contentsRevision(id)).isEqualTo(contents + 1);
        assertThat(review.approve(moderator, id, review.version(id)).statusCode()).isEqualTo(200);
        assertThat(review.reviewRows(id)).singleElement().satisfies(row ->
                assertThat(row.contentsRevision()).isEqualTo(contents + 1));
    }

    // IT-39-03: e the catalog flag later (snapshot flag)
    @Test
    @DisplayName("IT-39-03e A later catalog flag change does not make the change immaterial")
    void aLaterCatalogFlagChangeDoesNotChangeMateriality() throws Exception {
        var p = revisions.revisionProducts();
        var order = revisions.flaggedMixedOrder(p, api.actor("CUSTOMER"));
        String id = order.id();
        int flagged = revisions.lineOf(id, p.flagged());
        revisions.approve(moderator, order);
        int contents = review.contentsRevision(id);
        assertThat(api.edit(admin, p.flaggedView(), Map.of("requireValidation", false)))
                .containsEntry("requireValidation", false);
        var shown = revisions.revised(moderator, id, to(flagged, 1));
        assertThat(shown).containsEntry("review", "PENDING");
        assertThat(review.contentsRevision(id)).isEqualTo(contents + 1);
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
    }

    // IT-39-09: refused, replayed and rolled-back commands write no notice
    @Test
    @DisplayName("IT-39-09 refused, replayed and rolled-back revisions write no notice")
    void refusedReplayedAndRolledBackRevisionsWriteNoNotice() throws Exception {
        var p = revisions.revisionProducts();
        var order = revisions.threePackOrder(p, api.actor("CUSTOMER"));
        String id = order.id();
        int pack = revisions.lineOf(id, p.pack());
        revisions.refusedNow(moderator, id, List.of(change(pack, 4)), 400, "INVALID_REQUEST");
        long stale = review.version(id) + 1;
        revisions.refused(moderator, id, OrderRevisionTestApi.body(stale, List.of(change(pack, 2)),
                syntheticAgreementNote()), 409, "STALE_UPDATE");
        assertThat(revisions.revisionEvents(id)).isZero();
        try (var ignored = notifications.withFailingTrigger("outbox_events")) {
            assertError(revisions.revise(moderator, id, review.version(id), List.of(change(pack, 2)),
                    syntheticAgreementNote()), 500, "INTERNAL_ERROR");
        }
        assertThat(revisions.revisionEvents(id)).isZero();
        assertThat(revisions.revisionRows(id)).isEmpty();
        revisions.revised(moderator, id, to(pack, 2));
        assertThat(revisions.revisionEvents(id)).as("one per accepted command").isOne();
    }

    // IT-39-09: a failed send keeps the revision; failed list, backlog signal, minimal probes
    @Test
    @DisplayName("IT-39-09 a failed send keeps the revision and lists the Order in Failed messages")
    void aFailedSendKeepsTheRevisionAndCountsInTheSignals() throws Exception {
        var p = revisions.revisionProducts();
        var customer = notifications.customer(false);
        var order = revisions.threePackOrder(p, customer.actor());
        notifications.drain();
        ControlledNotificationProviders.reset();
        revisions.revised(moderator, order.id(), to(revisions.lineOf(order.id(), p.pack()), 2));
        Instant created = api.database().single("SELECT created_at FROM outbox_events WHERE order_id = ?::uuid "
                + "AND event_type = ?", OffsetDateTime.class, order.id(), REVISED).toInstant();
        Instant now = created.plus(Duration.ofMinutes(30));
        assertThat(api.application().bean(NotificationSignals.class).backlog(now, now).queued())
                .isEqualTo(Duration.between(created, now));
        ControlledNotificationProviders.script("SMS", ControlledNotificationProviders.REJECT);
        notifications.runOnce(t0());
        assertThat(notifications.delivery(order.tracking(), REVISED, "SMS").state()).isEqualTo("FAILED");
        assertThat(revisions.revisionRows(order.id())).hasSize(1);
        assertThat(notifications.listed(moderator, order.tracking())).as("listed in Failed messages").isTrue();
        assertThat(NotificationTestApi.message(notifications.staffMessages(moderator, order.id()), REVISED, "SMS"))
                .containsEntry("status", "FAILED");
        for (String group : List.of("liveness", "readiness")) {
            var probe = api.application().send("GET", "/actuator/health/" + group, Map.of(), null);
            assertThat(probe.statusCode()).as(group).isEqualTo(200);
            assertThat(json(probe)).as(group).isEqualTo(Map.of("status", "UP"));
        }
    }

    // IT-39-09: MESSAGE_FACTS amount (D17, K12)
    @Test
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

    // ---- IT-39-10 Empty Order ----

    // IT-39-10: a every line to zero is refused in each revisable status
    @Test
    @DisplayName("IT-39-10a Sending every line to zero is refused in Placed, Confirmed and Ready; Cancel order is the way")
    void everyLineToZeroIsRefusedInEachRevisableStatus() throws Exception {
        var p = revisions.revisionProducts();
        var k = api.actor("CUSTOMER");
        var d1 = dispatch.deliveryPerson();
        var placed = revisions.threePackOrder(p, k);
        var confirmed = revisions.threePackOrder(p, k);
        revisions.confirm(moderator, confirmed);
        var ready = revisions.threePackOrder(p, k);
        revisions.ready(moderator, ready, d1, false);
        for (var order : List.of(placed, confirmed, ready)) {
            String id = order.id();
            var all = to(revisions.lineOf(id, p.pack()), 0, revisions.lineOf(id, p.plain()), 0);
            var statuses = review.statusChanges(id);
            revisions.refusedNow(moderator, id, changes(all), 400, "INVALID_REQUEST");
            assertThat(review.statusChanges(id)).isEqualTo(statuses);
            assertThat(revisions.revisionRows(id)).isEmpty();
        }
        // b Cancel instead: the Ready Order is cancelled through Ticket 38.
        String id = ready.id();
        assertThat(cancels.staffCancel(moderator, id, review.version(id), REASON).statusCode()).isEqualTo(200);
        assertThat(cancels.storedStatus(id)).isEqualTo(CANCELLED);
        assertThat(cancels.cancelEvents(id)).isOne();
        assertThat(dispatch.listed(d1.session(), READY)).doesNotContain(id);
        assertError(dispatch.pickup(d1.session(), id, review.version(id)), 404, "NOT_FOUND");
        revisions.refusedNow(moderator, id, List.of(change(1, 0)), 409, "STALE_UPDATE");
    }

    // IT-39-10: c the last line kept
    @Test
    @DisplayName("IT-39-10c Removing every line but one is accepted and the Order keeps its status")
    void removingEveryLineButOneKeepsTheOrderInItsStatus() throws Exception {
        var p = revisions.revisionProducts();
        var order = revisions.threePackOrder(p, api.actor("CUSTOMER"));
        String id = order.id();
        int plain = revisions.lineOf(id, p.plain());
        var shown = revisions.revised(moderator, id, to(plain, 0));
        assertThat(shown).containsEntry("status", PLACED);
        assertThat(items(shown, "lines").stream().filter(l -> ((Integer) l.get("quantity")) > 0)).hasSize(1);
        revisions.assertRevised(shown, id, to(plain, 0));
    }

    // IT-39-10: d never past dispatch
    @Test
    @DisplayName("IT-39-10d An Out Order sent to zero is a 409, not a 400")
    void anOutOrderSentToZeroIsRefusedByStatusFirst() throws Exception {
        var d1 = dispatch.deliveryPerson();
        var out = cancels.orderIn(OUT, api.actor("CUSTOMER"), moderator, d1);
        revisions.refusedNow(moderator, out.id(), List.of(change(1, 0)), 409, "STALE_UPDATE");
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

    /** Statements prepared while one request is answered {@code 200}; prints the count and time. */
    private long statements(String label, Callable<HttpResponse<String>> request) throws Exception {
        Statistics statistics = api.application().bean(EntityManagerFactory.class).unwrap(SessionFactory.class)
                .getStatistics();
        statistics.setStatisticsEnabled(true);
        statistics.clear();
        long started = System.nanoTime();
        var response = request.call();
        long millis = (System.nanoTime() - started) / 1_000_000;
        assertThat(response.statusCode()).as(label).isEqualTo(200);
        long count = statistics.getPrepareStatementCount();
        System.out.printf("Ticket 39 IT-39-07 %s: %d statements, %d ms%n", label, count, millis);
        assertThat(count).as("%s: statistics measured this request", label).isPositive();
        return count;
    }
}
