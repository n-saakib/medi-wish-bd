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
import static bd.mediwish.catalog.DispatchTestApi.OUT;
import static bd.mediwish.catalog.DispatchTestApi.READY;
import static bd.mediwish.catalog.OrderRevisionTestApi.accountDetail;
import static bd.mediwish.catalog.OrderRevisionTestApi.change;
import static bd.mediwish.catalog.OrderRevisionTestApi.staffDetail;
import static bd.mediwish.catalog.OrderRevisionTestApi.syntheticAgreementNote;
import static bd.mediwish.catalog.OrderRevisionTestApi.text;
import static bd.mediwish.catalog.OrderRevisionTestApi.to;
import static bd.mediwish.catalog.PublicCartQuoteIT.line;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 39 IT-39-04 rows a to f and i (R1; K8, K9, K10, K13, A12): a revision never reprices and never converts a
 * line, the accepted evidence survives repeated revisions, dispatched contents stay frozen, and a placement replay
 * after a revision still answers with the placement-time figures. Rows g and h live in {@link DispatchRegressionIT}
 * and {@link CodCollectionRegressionIT}. Expected figures come from the accepted snapshot, never from current prices;
 * the accepted fingerprint is {@code ManualReviewTestApi.moneyFingerprint}, which excludes {@code revision_number}.
 */
@Tag("integration")
@Tag("regression")
@DisplayName("IT-39-04 revisions never reprice, convert or erase evidence (@cross-14-39, @cross-16-39, @cross-25-39, "
        + "@cross-40-39, @cross-41-39)")
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class OrderRevisionRegressionIT {
    private DiscountTestApi api;
    private CheckoutApi checkout;
    private NotificationTestApi notifications;
    private ManualReviewTestApi review;
    private DispatchTestApi dispatch;
    private DeliveryOutcomeTestApi outcomes;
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

    // IT-39-04: a promotion expiry cannot reprice (CASES-71, Q21; @cross-16-39)
    @Test
    @DisplayName("IT-39-04a An ended Discount and a higher price never reprice a retained line")
    void anEndedDiscountAndAHigherPriceNeverRepriceARetainedLine() throws Exception {
        var p = revisions.revisionProducts();
        var k = api.actor("CUSTOMER");
        var order = revisions.threePackOrder(p, k);
        String id = order.id();
        int pack = revisions.lineOf(id, p.pack());
        var fingerprint = review.moneyFingerprint(id);

        api.end(admin, p.discount());
        api.price(admin, api.get(admin, p.pack()), "40.00");
        assertThat(String.valueOf(PublicCatalogIT.priceRoute(api, p.pack()).get("price")))
                .as("positive control: a new quote shows the new price").isEqualTo("40.00");

        var shown = revisions.revised(moderator, id, to(pack, 2));
        revisions.assertRevised(shown, id, to(pack, 2));
        var line = items(shown, "lines").stream().filter(l -> l.get("line").equals(pack)).findFirst().orElseThrow();
        assertThat(line).containsEntry("unitPrice", "27.00").containsEntry("lineTotal", "54.00");
        assertThat(((Map<?, ?>) shown.get("summary")).get("saving")).isEqualTo(
                text(OrderRevisionTestApi.PACK_UNIT_SAVING.multiply(BigDecimal.TWO)));
        revisions.assertCustomerRevised(revisions.customerView(order), id, to(pack, 2));
        assertThat(review.moneyFingerprint(id)).as("discount, kind, value and saving stay in the snapshot")
                .isEqualTo(fingerprint);
    }

    // IT-39-04: b a larger promotion later (@cross-16-39)
    @Test
    @DisplayName("IT-39-04b A larger promotion added later reprices neither up nor down")
    void aLargerPromotionAddedLaterRepricesNothing() throws Exception {
        var p = revisions.revisionProducts();
        var k = api.actor("CUSTOMER");
        var order = review.place(k, line(p.pack(), 3), line(p.plain(), 2));
        String id = order.id();
        int pack = revisions.lineOf(id, p.pack());
        var fingerprint = review.moneyFingerprint(id);
        var category = api.discount(admin, "CATEGORY", p.categoryId(), "PERCENTAGE", "25", TODAY, null);
        try {
            assertThat(String.valueOf(PublicCatalogIT.priceRoute(api, p.pack()).get("price")))
                    .as("positive control: a new quote shows the 25% price").isEqualTo("22.50");
            var shown = revisions.revised(moderator, id, to(pack, 2));
            revisions.assertRevised(shown, id, to(pack, 2));
            var line = items(shown, "lines").stream().filter(l -> l.get("line").equals(pack)).findFirst()
                    .orElseThrow();
            assertThat(line).containsEntry("unitPrice", "27.00").containsEntry("lineTotal", "54.00");
            assertThat(review.moneyFingerprint(id)).isEqualTo(fingerprint);
        } finally {
            api.end(admin, category);
        }
    }

    // IT-39-04: c a pack cannot convert to tablets (CASES-66, 67; @cross-14-39)
    @Test
    @DisplayName("IT-39-04c A pack cannot be revised into tablets; a later sale-unit edit changes nothing stored")
    void aPackCannotBeConvertedToTabletsAndTheStoredSaleUnitStays() throws Exception {
        var p = revisions.revisionProducts();
        var d1 = dispatch.deliveryPerson();
        var k = api.actor("CUSTOMER");
        var order = revisions.threePackOrder(p, k);
        String id = order.id();
        int pack = revisions.lineOf(id, p.pack());
        revisions.ready(moderator, order, d1, false);
        assertThat(api.edit(admin, api.get(admin, p.pack()), Map.of("saleUnit", "Tablet")))
                .containsEntry("saleUnit", "Tablet");

        revisions.refusedNow(moderator, id, List.of(change(pack, 25)), 400, "INVALID_REQUEST");
        revisions.refusedNow(moderator, id, List.of(change(pack, 2.5)), 400, "INVALID_REQUEST");
        var saleUnit = change(pack, 2);
        saleUnit.put("saleUnit", "Tablet");
        revisions.refusedNow(moderator, id, List.of(saleUnit), 400, "INVALID_REQUEST");
        var unit = change(pack, 2);
        unit.put("unit", "TABLET");
        revisions.refusedNow(moderator, id, List.of(unit), 400, "INVALID_REQUEST");

        var shown = revisions.revised(moderator, id, to(pack, 2));
        var staffLine = items(shown, "lines").stream().filter(l -> l.get("line").equals(pack)).findFirst()
                .orElseThrow();
        assertThat(staffLine).containsEntry("saleUnit", OrderRevisionTestApi.PACK_UNIT).containsEntry("quantity", 2);
        var customerLine = items(accountDetail(checkout.detail(k, id)), "lines").stream()
                .filter(l -> l.get("saleUnit").equals(OrderRevisionTestApi.PACK_UNIT)).findFirst().orElseThrow();
        assertThat(customerLine).containsEntry("quantity", 2);
        var delivered = dispatch.item(d1.session(), READY, id);
        assertThat(items(delivered, "lines")).filteredOn(l -> l.get("quantity").equals(2)).singleElement()
                .satisfies(l -> assertThat(l).containsEntry("saleUnit", OrderRevisionTestApi.PACK_UNIT));
    }

    // IT-39-04: d no automatic substitution and no money work (@cross-14-39)
    @Test
    @DisplayName("IT-39-04d A revision only shrinks the line set and does no stock, price, refund or catalog work")
    void aRevisionOnlyShrinksTheLineSetAndTouchesNoCatalogOrMoney() throws Exception {
        var p = revisions.revisionProducts();
        var order = revisions.threePackOrder(p, api.actor("CUSTOMER"));
        String id = order.id();
        int pack = revisions.lineOf(id, p.pack());
        int plain = revisions.lineOf(id, p.plain());
        assertThat(api.edit(admin, api.get(admin, p.pack()), Map.of("active", false))).containsEntry("active", false);
        var similar = PublicCatalogIT.listed(api, admin, "EQUIPMENT", p.categoryId(),
                Map.of("name", "Synthetic similar " + PublicCatalogIT.token()), "12.50");
        assertThat(similar).containsEntry("active", true);
        var lines = dispatch.lineRows(id);
        var fingerprint = review.moneyFingerprint(id);
        var catalog = outcomes.catalogFingerprint();

        revisions.revised(moderator, id, to(plain, 0));
        revisions.revised(moderator, id, to(pack, 2));
        assertThat(dispatch.lineRows(id)).as("no line added, replaced or removed").isEqualTo(lines);
        assertThat(revisions.accepted(id)).extracting(OrderRevisionTestApi.Accepted::itemId)
                .doesNotContain((String) similar.get("id")).containsOnly(p.pack(), p.plain());
        assertThat(outcomes.catalogFingerprint()).isEqualTo(catalog);
        assertThat(review.moneyFingerprint(id)).isEqualTo(fingerprint);
        assertThat(review.outboxEvents(id)).containsOnly("ORDER_PLACED", "ORDER_REVISED");
        assertThat(revisions.revisionEvents(id)).isEqualTo(2);
    }

    // IT-39-04: e dispatched contents frozen (@cross-40-39, @cross-41-39)
    @Test
    @DisplayName("IT-39-04e The contents of an Out Order are frozen")
    void theContentsOfAnOutOrderAreFrozen() throws Exception {
        var k = api.actor("CUSTOMER");
        var d1 = dispatch.deliveryPerson();
        var p = revisions.revisionProducts();
        var out = revisions.threePackIn(OUT, p, k, moderator, d1);
        var item = dispatch.item(d1.session(), OUT, out.id());
        var lines = dispatch.lineRows(out.id());
        long version = review.version(out.id());
        revisions.refused(moderator, out.id(), OrderRevisionTestApi.body(version,
                List.of(change(revisions.lineOf(out.id(), p.pack()), 2)), syntheticAgreementNote()), 409,
                "STALE_UPDATE");
        assertThat(dispatch.item(d1.session(), OUT, out.id())).isEqualTo(item);
        assertThat(dispatch.lineRows(out.id())).isEqualTo(lines);
    }

    // IT-39-04: f originals survive repeated revisions (@cross-34-39)
    @Test
    @DisplayName("IT-39-04f Five successive reductions leave the original lines and each record reproducible")
    void originalsSurviveRepeatedRevisionsAndEachRecordIsReproducible() throws Exception {
        var p = revisions.revisionProducts();
        var order = review.place(api.actor("CUSTOMER"), line(p.plain(), 6), line(p.pack(), 1));
        String id = order.id();
        int plain = revisions.lineOf(id, p.plain());
        var fingerprint = review.moneyFingerprint(id);
        var lines = dispatch.lineRows(id);
        for (int quantity = 5; quantity >= 1; quantity--) {
            var shown = revisions.revised(moderator, id, to(plain, quantity));
            revisions.assertRevised(shown, id, to(plain, quantity));
        }
        assertThat(review.moneyFingerprint(id)).isEqualTo(fingerprint);
        assertThat(dispatch.lineRows(id)).isEqualTo(lines);
        var rows = revisions.revisionRows(id);
        assertThat(rows).hasSize(5);
        for (int i = 0; i < rows.size(); i++) {
            var row = rows.get(i);
            int quantity = 5 - i;
            assertThat(row.number()).isEqualTo(i + 2);
            var expected = revisions.expected(id, to(plain, quantity));
            assertThat(row.items()).isEqualByComparingTo(expected.items());
            assertThat(row.total()).isEqualByComparingTo(expected.total());
            BigDecimal fromLines = BigDecimal.ZERO;
            for (String entry : row.lines()) fromLines = fromLines.add(new BigDecimal(entry.substring(entry.indexOf('=') + 1)));
            assertThat(row.items()).as("record %d reproducible from its own line rows", row.number())
                    .isEqualByComparingTo(fromLines);
            assertThat(row.total()).isEqualByComparingTo(row.items().add(row.fee()));
            assertThat(row.lines()).contains(plain + ":" + (quantity + 1) + ">" + quantity + "="
                    + text(OrderRevisionTestApi.PLAIN_UNIT_PRICE.multiply(BigDecimal.valueOf(quantity))));
        }
        assertThat(revisions.acceptedQuantities(id)).containsEntry(plain, 6);
        assertThat(revisions.staffView(moderator, id)).containsEntry("revision", 6);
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
