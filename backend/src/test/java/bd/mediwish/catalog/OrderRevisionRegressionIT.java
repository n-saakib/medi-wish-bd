package bd.mediwish.catalog;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.DispatchTestApi.OUT;
import static bd.mediwish.catalog.DispatchTestApi.READY;
import static bd.mediwish.catalog.OrderRevisionTestApi.accountDetail;
import static bd.mediwish.catalog.OrderRevisionTestApi.change;
import static bd.mediwish.catalog.OrderRevisionTestApi.staffDetail;
import static bd.mediwish.catalog.OrderRevisionTestApi.syntheticAgreementNote;
import static bd.mediwish.catalog.OrderRevisionTestApi.text;
import static bd.mediwish.catalog.OrderRevisionTestApi.to;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static bd.mediwish.testsupport.ApiAssertions.assertError;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 39 IT-39-02 (I1) and IT-39-04 rows a to d, f and i, with the revision cap of IT-39-01 (R1; K8, K9, K10, K13,
 * K17, A12): a chain of revisions is collected once at the latest payable, a revision never reprices and never
 * converts a line, the accepted evidence survives twenty revisions, and a placement replay after a revision still
 * answers with the placement-time figures. Rows g and h live in {@link DispatchRegressionIT} and
 * {@link CodCollectionIT}; row e in {@link OrderRevisionIT}. Expected figures come from the accepted snapshot, never
 * from current prices; the accepted fingerprint is {@code ManualReviewTestApi.moneyFingerprint}, which excludes
 * {@code revision_number}.
 */
@Tag("integration")
@DisplayName("IT-39 order revision chain, cap, snapshot and replay (@cross-14-39, @cross-16-39, @cross-25-39, "
        + "@cross-34-39, @cross-40-39, @cross-41-39, @cross-42-39)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class OrderRevisionRegressionIT {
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

    // IT-39-01: j cap (D12, K17) and IT-39-04: f originals survive repeated revisions (@cross-34-39)
    @Test
    @Tag("contract")
    @Tag("regression")
    @DisplayName("IT-39-01j The twentieth revision succeeds and the twenty-first is refused")
    void anOrderHoldsAtMostTwentyRevisions() throws Exception {
        var p = revisions.revisionProducts();
        var order = review.place(api.actor("CUSTOMER"), line(p.plain(), 21), line(p.pack(), 1));
        String id = order.id();
        int plain = revisions.lineOf(id, p.plain());
        var fingerprint = review.moneyFingerprint(id);
        var lines = dispatch.lineRows(id);
        Map<String, Object> shown = null;
        for (int quantity = 20; quantity >= 1; quantity--) {
            shown = revisions.revised(moderator, id, to(plain, quantity));
            revisions.assertRevised(shown, id, to(plain, quantity));
        }
        assertThat(revisions.revisionNumber(id)).isEqualTo(21);
        assertThat(items(shown, "revisions")).hasSize(20);
        assertThat(review.moneyFingerprint(id)).isEqualTo(fingerprint);
        assertThat(dispatch.lineRows(id)).as("original lines").isEqualTo(lines);
        assertThat(revisions.acceptedQuantities(id)).containsEntry(plain, 21);

        var rows = revisions.revisionRows(id);
        assertThat(rows).hasSize(20);
        for (int i = 0; i < rows.size(); i++) {
            var row = rows.get(i);
            int quantity = 20 - i;
            assertThat(row.number()).isEqualTo(i + 2);
            var expected = revisions.expected(id, to(plain, quantity));
            assertThat(row.items()).isEqualByComparingTo(expected.items());
            assertThat(row.total()).isEqualByComparingTo(expected.total());
            BigDecimal fromLines = BigDecimal.ZERO;
            for (String entry : row.lines()) {
                fromLines = fromLines.add(new BigDecimal(entry.substring(entry.indexOf('=') + 1)));
            }
            assertThat(row.items()).as("record %d reproducible from its own line rows", row.number())
                    .isEqualByComparingTo(fromLines);
            assertThat(row.total()).isEqualByComparingTo(row.items().add(row.fee()));
            // The previous quantity is the quantity of the record before.
            assertThat(row.lines()).contains(plain + ":" + (quantity + 1) + ">" + quantity + "="
                    + text(OrderRevisionTestApi.PLAIN_UNIT_PRICE.multiply(BigDecimal.valueOf(quantity))));
        }

        revisions.refusedNow(moderator, id, List.of(change(plain, 0)), 409, "STALE_UPDATE");
        assertThat(revisions.revisionRows(id)).isEqualTo(rows);
        assertThat(revisions.revisionEvents(id)).isEqualTo(20);
        assertThat(revisions.staffView(moderator, id)).containsEntry("revision", 21);
    }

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
        assertThat(revisions.revisionNumber(id)).isEqualTo(3);
        assertThat(revisions.revisionRows(id)).allSatisfy(row -> assertThat(row.lines()).hasSize(2));
    }

    /** A catalog change after placement that must not reprice the retained line. */
    private enum Later { ENDED_DISCOUNT_AND_HIGHER_PRICE, LARGER_PROMOTION }

    // IT-39-04: a, b, c, d (CASES-66, 67, 71, Q21; @cross-14-39, @cross-16-39)
    @Test
    @DisplayName("IT-39-04a An ended Discount and a higher price never reprice a retained line")
    void anEndedDiscountAndAHigherPriceNeverRepriceARetainedLine() throws Exception {
        var d1 = dispatch.deliveryPerson();
        for (var row : Later.values()) {
            var p = revisions.revisionProducts();
            assertThat(p.packView()).containsEntry("saleUnit", OrderRevisionTestApi.PACK_UNIT);
            var before = PublicCatalogIT.priceRoute(api, p.pack());
            assertThat(String.valueOf(before.get("sellingPrice"))).isEqualTo("30.00");
            assertThat(String.valueOf(before.get("price"))).isEqualTo("27.00");
            var k = api.actor("CUSTOMER");
            var order = revisions.threePackOrder(p, k);
            String id = order.id();
            int pack = revisions.lineOf(id, p.pack());
            int plain = revisions.lineOf(id, p.plain());
            Map<String, Object> category = null;
            try {
                Map<Integer, Integer> change;
                if (row == Later.ENDED_DISCOUNT_AND_HIGHER_PRICE) {
                    api.end(admin, p.discount());
                    api.price(admin, api.get(admin, p.pack()), "40.00");
                    assertThat(String.valueOf(PublicCatalogIT.priceRoute(api, p.pack()).get("price")))
                            .as("positive control: a new quote shows the new price").isEqualTo("40.00");
                    assertThat(api.edit(admin, api.get(admin, p.pack()), Map.of("saleUnit", "Tablet")))
                            .containsEntry("saleUnit", "Tablet");
                    assertThat(api.edit(admin, api.get(admin, p.pack()), Map.of("active", false)))
                            .containsEntry("active", false);
                    assertThat(PublicCatalogIT.listed(api, admin, "EQUIPMENT", p.categoryId(),
                            Map.of("name", "Synthetic similar " + PublicCatalogIT.token()), "12.50"))
                            .containsEntry("active", true);
                    // A removal is where a substitute could slip in.
                    change = to(pack, 2, plain, 0);
                } else {
                    category = api.discount(admin, "CATEGORY", p.categoryId(), "PERCENTAGE", "25", TODAY, null);
                    assertThat(String.valueOf(PublicCatalogIT.priceRoute(api, p.pack()).get("price")))
                            .as("positive control: a new quote shows the 25% price").isEqualTo("22.50");
                    change = to(pack, 2);
                }
                var lineRows = dispatch.lineRows(id);
                var fingerprint = review.moneyFingerprint(id);
                var catalog = outcomes.catalogFingerprint();

                var shown = revisions.revised(moderator, id, change);
                revisions.assertRevised(shown, id, change);
                var line = items(shown, "lines").stream().filter(l -> l.get("line").equals(pack)).findFirst()
                        .orElseThrow();
                assertThat(line).as(row.name()).containsEntry("unitPrice", "27.00").containsEntry("lineTotal", "54.00")
                        .containsEntry("saleUnit", OrderRevisionTestApi.PACK_UNIT).containsEntry("quantity", 2);
                assertThat(object(shown.get("summary"))).as(row.name()).containsEntry("saving", "6.00");
                revisions.assertCustomerRevised(revisions.customerView(order), id, change);
                var customerLine = items(accountDetail(checkout.detail(k, id)), "lines").stream()
                        .filter(l -> l.get("saleUnit").equals(OrderRevisionTestApi.PACK_UNIT)).findFirst()
                        .orElseThrow();
                assertThat(customerLine).as(row.name()).containsEntry("quantity", 2);

                assertThat(dispatch.lineRows(id)).as("no line added, replaced or removed").isEqualTo(lineRows);
                assertThat(revisions.accepted(id)).extracting(OrderRevisionTestApi.Accepted::itemId)
                        .containsOnly(p.pack(), p.plain());
                assertThat(outcomes.catalogFingerprint()).as(row.name()).isEqualTo(catalog);
                assertThat(review.moneyFingerprint(id)).as("discount, kind, value and saving stay in the snapshot")
                        .isEqualTo(fingerprint);
                assertThat(review.outboxEvents(id)).as(row.name()).containsOnly("ORDER_PLACED", "ORDER_REVISED");
                assertThat(revisions.revisionEvents(id)).as(row.name()).isOne();

                revisions.ready(moderator, order, d1, false);
                assertThat(items(dispatch.item(d1.session(), READY, id), "lines"))
                        .filteredOn(l -> l.get("quantity").equals(2)).singleElement()
                        .satisfies(l -> assertThat(l).containsEntry("saleUnit", OrderRevisionTestApi.PACK_UNIT));
            } finally {
                if (category != null) api.end(admin, category);
            }
        }
    }

    // IT-39-04: i placement replay (D18, A12; @cross-25-39)
    @Test
    @DisplayName("IT-39-04i A placement replay after a revision answers with the placement-time figures and writes nothing")
    void aPlacementReplayAfterARevisionAnswersWithThePlacementTimeFiguresAndWritesNothing() throws Exception {
        var p = revisions.revisionProducts();
        var k = api.actor("CUSTOMER");
        var lines = List.of(line(p.pack(), 3), line(p.plain(), 1));
        checkout.fillCart(k, lines);
        var body = checkout.body(UUID.randomUUID(), lines);
        var placed = CheckoutApi.placed(checkout.placeAccount(k, body), 201, false);
        String id = review.orderId(CheckoutApi.trackingNumber(placed));
        int pack = revisions.lineOf(id, p.pack());

        revisions.revised(moderator, id, to(pack, 2));
        var fingerprint = checkout.fingerprint();
        var revisionRows = revisions.revisionText(id);
        var replay = CheckoutApi.placed(checkout.placeAccount(k, body), 200, false);
        assertThat(replay.get("order")).as("placement-time summary, total and stored status")
                .isEqualTo(placed.get("order"));
        assertThat(checkout.fingerprint()).as("the replay writes nothing").isEqualTo(fingerprint);
        assertThat(revisions.revisionText(id)).isEqualTo(revisionRows);
        assertThat(outcomes.events(id, "ORDER_PLACED")).isOne();
        assertThat(revisions.revisionEvents(id)).isOne();
        assertThat(revisions.staffView(moderator, id)).containsEntry("revision", 2);
        staffDetail(checkout.staffDetail(moderator, id));
    }
}
