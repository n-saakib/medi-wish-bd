package bd.mediwish.catalog;

import bd.mediwish.testsupport.ApiAssertions;
import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

import static bd.mediwish.catalog.CatalogVersionIT.versionView;
import static bd.mediwish.catalog.DiscountTestApi.TODAY;
import static bd.mediwish.catalog.DiscountTestApi.id;
import static bd.mediwish.catalog.DiscountTestApi.items;
import static bd.mediwish.catalog.DiscountTestApi.object;
import static bd.mediwish.catalog.PublicCatalogIT.CARD_KEYS;
import static bd.mediwish.catalog.PublicCatalogIT.DISCOUNT_KEYS;
import static bd.mediwish.catalog.PublicCatalogIT.PRICE_KEYS;
import static bd.mediwish.catalog.PublicCatalogIT.assertCardShape;
import static bd.mediwish.catalog.PublicCatalogIT.categoryActive;
import static bd.mediwish.catalog.PublicCatalogIT.draft;
import static bd.mediwish.catalog.PublicCatalogIT.image;
import static bd.mediwish.catalog.PublicCatalogIT.listed;
import static bd.mediwish.catalog.PublicCatalogIT.price;
import static bd.mediwish.catalog.PublicCatalogIT.ok;
import static bd.mediwish.catalog.PublicCatalogIT.priceRoute;
import static bd.mediwish.catalog.PublicCatalogIT.publicImage;
import static bd.mediwish.catalog.PublicCatalogIT.read;
import static bd.mediwish.catalog.PublicCatalogIT.token;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Homepage offers over real HTTP and PostgreSQL (Tickets 18, 20 and 68). Each test starts its own isolated schema, so
 * the cap of 5 and the empty case are fully controlled. The harness checks {@code Cache-Control: no-store} and {@code X-Request-ID}
 * on every response. Because the service drops candidates without an applied Discount, an over-inclusive candidate
 * query is invisible over HTTP; {@link #candidateIds} asserts the query's own result where that matters.
 */
@Tag("integration")
@Tag("regression")
@ExtendWith(OutputCaptureExtension.class)
class PublicDiscountedProductsIT {
    private static final String PATH = "/api/discounted-products";
    // The frontend reads public JSON with readJsonResponse(response, 256 * 1024).
    private static final int FRONTEND_READ_LIMIT = 262_144;

    // I1-01, I1-02, I1-03, I1-09, R1-09
    @Test
    @Tag("security")
    void offerCardsEqualTheCategoryCardsAtAFixedStatementCount(CapturedOutput output) throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
            var statistics = api.application().bean(EntityManagerFactory.class)
                    .unwrap(SessionFactory.class).getStatistics();
            statistics.setStatisticsEnabled(true);
            offers(api);

            statistics.clear();
            var none = read(api, PATH);
            long empty = statistics.getPrepareStatementCount();
            assertThat(none.statusCode()).isEqualTo(200);
            assertThat(none.body()).isEqualTo("{\"items\":[]}");

            var categories = List.of(api.category(admin), api.category(admin), api.category(admin));
            var category = categories.getFirst();
            String prefix = "Offer " + token() + " ";
            var first = named(api, admin, category, prefix + "one", "100.00");
            var upload = image(api, admin, first.get("id"), ProductImageTestApi.png(2, 2), "Front");
            api.discount(admin, "PRODUCT", id(first), "PERCENTAGE", "30", TODAY, null);
            statistics.clear();
            var single = offers(api);
            long one = statistics.getPrepareStatementCount();

            assertThat(single).hasSize(1);
            var card = single.getFirst();
            assertCardShape(card);
            assertThat(card.keySet()).containsExactlyInAnyOrderElementsOf(CARD_KEYS);
            var cardPrice = object(card.get("price"));
            assertThat(cardPrice.keySet()).containsExactlyInAnyOrderElementsOf(PRICE_KEYS);
            assertThat(object(cardPrice.get("discount")).keySet())
                    .containsExactlyInAnyOrderElementsOf(DISCOUNT_KEYS);
            assertThat(card).containsEntry("id", first.get("id"));
            assertThat(cardPrice).isEqualTo(price("100.00", "70.00", "30.00",
                    Map.of("targetType", "PRODUCT", "kind", "PERCENTAGE", "value", "30")));
            assertThat(cardPrice).isEqualTo(priceRoute(api, first.get("id")));
            assertThat(card).isEqualTo(categoryCard(api, category, first));
            assertThat(card.get("image")).isEqualTo(publicImage(upload));

            // Eleven more over three Categories; 21 percent has no image, so one of the top five shows none.
            var created = new LinkedHashMap<Integer, Map<String, Object>>();
            for (int i = 0; i < 11; i++) {
                int percent = 11 + i;
                var product = named(api, admin, categories.get(i % 3), prefix + percent, "100.00");
                if (percent != 21) {
                    image(api, admin, product.get("id"), ProductImageTestApi.png(2, 2), "Offer " + percent);
                }
                api.discount(admin, "PRODUCT", id(product), "PERCENTAGE", Integer.toString(percent), TODAY, null);
                created.put(percent, product);
            }
            statistics.clear();
            var response = read(api, PATH);
            long twelve = statistics.getPrepareStatementCount();
            var top = offers(api);
            assertThat(offerIds(top)).containsExactly(first.get("id"), created.get(21).get("id"),
                    created.get(20).get("id"), created.get(19).get("id"), created.get(18).get("id"));
            assertThat(savings(top)).containsExactly("30.00", "21.00", "20.00", "19.00", "18.00");
            assertThat(top.get(1).get("image")).isNull();
            assertThat(top.get(2).get("image")).isNotNull()
                    .isEqualTo(categoryCard(api, categories.get(9 % 3), created.get(20)).get("image"));

            assertThat(empty).as("no candidates: one statement").isEqualTo(1);
            assertThat(one).as("one offer: candidates, discounts, images").isEqualTo(3);
            assertThat(twelve).as("twelve candidates in three Categories cost the same as one").isEqualTo(3);
            // Smoke check only: five minimum-size cards are far below the limit by construction.
            assertThat(response.body().getBytes(StandardCharsets.UTF_8).length).isLessThan(FRONTEND_READ_LIMIT);

            var invalidBearer = PublicCatalogIT.checked(api.application().send("GET", PATH,
                    Map.of("Authorization", "Bearer not-a-token"), null));
            assertThat(invalidBearer.statusCode()).isEqualTo(200);
            assertThat(invalidBearer.body()).isEqualTo(response.body());
            // Positive control: request logging reached the captured output, so the omission check is meaningful.
            assertThat(output.getAll()).contains("\"message\":\"HTTP response status=200");
            ApiAssertions.assertOmits("captured output", output.getAll(), List.of(prefix,
                    (String) first.get("id"), (String) created.get(21).get("id")));
        }
    }

    // R1-01, R1-06, R1-07
    @Test
    void theFiveBiggestSavingSharesAreListedWithoutStackingAndEndingOneAdmitsTheSixth() throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
            // A share, not an amount: 20 percent of 50.00 ranks above 100.00 off 1000.00.
            var plain = api.category(admin);
            var flat = named(api, admin, plain, "Rank flat", "1000.00");
            var percentage = named(api, admin, plain, "Rank percentage", "50.00");
            api.discount(admin, "PRODUCT", id(flat), "FLAT", "100.00", TODAY, null);
            api.discount(admin, "PRODUCT", id(percentage), "PERCENTAGE", "20", TODAY, null);
            var offers = offers(api);
            assertThat(offerIds(offers)).containsExactly(percentage.get("id"), flat.get("id"));
            assertThat(savings(offers)).containsExactly("10.00", "100.00");

            // Product and Category Discounts never stack; the greater saving wins.
            var smallCategory = api.category(admin);
            var productWins = named(api, admin, smallCategory, "Rank product wins", "200.00");
            api.discount(admin, "CATEGORY", id(smallCategory), "PERCENTAGE", "10", TODAY, null);
            api.discount(admin, "PRODUCT", id(productWins), "FLAT", "50.00", TODAY, null);
            var largeCategory = api.category(admin);
            var categoryWins = named(api, admin, largeCategory, "Rank category wins", "200.00");
            api.discount(admin, "CATEGORY", id(largeCategory), "PERCENTAGE", "40", TODAY, null);
            api.discount(admin, "PRODUCT", id(categoryWins), "FLAT", "50.00", TODAY, null);
            offers = offers(api);
            assertThat(offerIds(offers)).containsExactly(categoryWins.get("id"), productWins.get("id"),
                    percentage.get("id"), flat.get("id"));
            assertThat(object(offers.get(1).get("price"))).isEqualTo(price("200.00", "150.00", "50.00",
                    Map.of("targetType", "PRODUCT", "kind", "FLAT", "value", "50.00")));
            assertThat(object(offers.getFirst().get("price"))).isEqualTo(price("200.00", "120.00", "80.00",
                    Map.of("targetType", "CATEGORY", "kind", "PERCENTAGE", "value", "40")));

            // Six more: only five are listed, ties go by name, and ending one admits the sixth.
            var six = new LinkedHashMap<Integer, Map<String, Object>>();
            var discounts = new LinkedHashMap<Integer, Map<String, Object>>();
            for (int percent = 10; percent <= 60; percent += 10) {
                var product = named(api, admin, plain, "Rank six " + percent, "100.00");
                six.put(percent, product);
                discounts.put(percent, api.discount(admin, "PRODUCT", id(product), "PERCENTAGE",
                        Integer.toString(percent), TODAY, null));
            }
            offers = offers(api);
            assertThat(offerIds(offers)).containsExactly(six.get(60).get("id"), six.get(50).get("id"),
                    categoryWins.get("id"), six.get(40).get("id"), six.get(30).get("id"));
            assertThat(savings(offers)).containsExactly("60.00", "50.00", "80.00", "40.00", "30.00");
            api.end(admin, discounts.get(60));
            offers = offers(api);
            assertThat(offerIds(offers)).containsExactly(six.get(50).get("id"), categoryWins.get("id"),
                    six.get(40).get("id"), six.get(30).get("id"), productWins.get("id"));
            assertThat(savings(offers)).containsExactly("50.00", "80.00", "40.00", "30.00", "50.00");
        }
    }

    // I1-05, I1-06, I1-07, I1-08, I1-10, I1-11; Ticket 20 T5 (U1)
    @Test
    void theDiscountWindowIsInclusiveOnBothEndsInEveryPublicRead() throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
            var category = api.category(admin);
            var windowed = named(api, admin, category, "Window a", "100.00");
            api.discount(admin, "PRODUCT", id(windowed), "PERCENTAGE", "20", TODAY.plusDays(1), TODAY.plusDays(3));
            var openCategory = api.category(admin);
            var open = named(api, admin, openCategory, "Window b", "200.00");
            api.discount(admin, "CATEGORY", id(openCategory), "PERCENTAGE", "20", TODAY.plusDays(1), null);
            var handEnded = named(api, admin, category, "Window c", "100.00");
            var byHand = api.discount(admin, "PRODUCT", id(handEnded), "PERCENTAGE", "10", TODAY.plusDays(1), null);

            var unchangedWindowed = price("100.00", "100.00", "0.00", null);
            var unchangedOpen = price("200.00", "200.00", "0.00", null);
            var runningWindowed = price("100.00", "80.00", "20.00",
                    Map.of("targetType", "PRODUCT", "kind", "PERCENTAGE", "value", "20"));
            var runningOpen = price("200.00", "160.00", "40.00",
                    Map.of("targetType", "CATEGORY", "kind", "PERCENTAGE", "value", "20"));

            var before = versionView(api);
            assertThat(before).containsEntry("businessDate", TODAY.toString());
            assertThat(offers(api)).as("I1-05 before start").isEmpty();
            assertThat(candidateIds(api, TODAY)).as("I1-05 no candidate before start").isEmpty();
            assertEveryRead(api, category, windowed, unchangedWindowed, "before start");
            assertEveryRead(api, openCategory, open, unchangedOpen, "before start");

            api.today(TODAY.plusDays(1));
            // A Discount reaching its start date needs no write: only the business date changes.
            assertThat(versionView(api)).containsEntry("businessDate", TODAY.plusDays(1).toString())
                    .containsEntry("version", before.get("version"))
                    .containsEntry("generation", before.get("generation"));
            assertThat(offerIds(offers(api))).as("I1-06 on start date")
                    .containsExactly(windowed.get("id"), open.get("id"), handEnded.get("id"));
            assertEveryRead(api, category, windowed, runningWindowed, "on start date");
            assertEveryRead(api, openCategory, open, runningOpen, "on start date");

            api.end(admin, byHand);
            assertThat(offerIds(offers(api))).as("I1-10 ended by hand")
                    .containsExactly(windowed.get("id"), open.get("id"));
            assertThat(candidateIds(api, TODAY.plusDays(1))).as("an ended Discount makes no candidate")
                    .containsExactlyInAnyOrder(open.get("id"), windowed.get("id"));

            api.today(TODAY.plusDays(3));
            assertThat(offerIds(offers(api))).as("I1-07 on end date")
                    .containsExactly(windowed.get("id"), open.get("id"));
            assertEveryRead(api, category, windowed, runningWindowed, "on end date");

            api.today(TODAY.plusDays(4));
            assertThat(offerIds(offers(api))).as("I1-08 day after end").containsExactly(open.get("id"));
            assertThat(candidateIds(api, TODAY.plusDays(4))).as("I1-08 no candidate after end")
                    .containsExactly(open.get("id"));
            assertEveryRead(api, category, windowed, unchangedWindowed, "day after end");

            // review finding #3: a Discount without an end date stays a candidate and stays listed.
            api.today(TODAY.plusDays(365));
            assertThat(offerIds(offers(api))).as("open-ended, a year later").containsExactly(open.get("id"));
            assertThat(candidateIds(api, TODAY.plusDays(365))).containsExactly(open.get("id"));
            assertEveryRead(api, openCategory, open, runningOpen, "a year later");
        }
    }

    @Test
    void movingAndRepricingAProductChangesTheOffers() throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
            var deal = api.category(admin);
            var plain = api.category(admin);
            api.discount(admin, "CATEGORY", id(deal), "PERCENTAGE", "20", TODAY, null);
            var product = api.activeProduct(admin, id(plain), "100.00");
            assertThat(offerIds(offers(api))).as("before the move").doesNotContain(product.get("id"));

            product = api.edit(admin, product, Map.of("categoryId", deal.get("id")));
            var offers = offers(api);
            assertThat(offerIds(offers)).containsExactly(product.get("id"));
            assertThat(saving(offers, product)).isEqualTo("20.00");

            product = api.price(admin, product, "250.00");
            assertThat(object(offers(api).getFirst().get("price"))).isEqualTo(price("250.00", "200.00", "50.00",
                    Map.of("targetType", "CATEGORY", "kind", "PERCENTAGE", "value", "20")));

            api.edit(admin, product, Map.of("categoryId", plain.get("id")));
            assertThat(offerIds(offers(api))).as("moved back").doesNotContain(product.get("id"));
            assertThat(priceRoute(api, product.get("id"))).containsEntry("discount", null);
        }
    }

    // I1-04, I1-10, I1-11, R1-02, R1-03, R1-04, R1-08. Each group ends its Discounts, so the cap never hides a row.
    @Test
    void onlyListedProductsWithAnAppliedDiscountAreOffered() throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
            categoryDiscountListsEveryProduct(api, admin);
            aDeactivatedProductIsNotListedButKeepsItsDiscount(api, admin);
            anUnpricedDraftIsNeverListed(api, admin);
            aDeactivatedCategoryKeepsItsProductsListed(api, admin);
            aDiscountThatDoesNotApplyListsNothing(api, admin);
            siblingsAndOtherCategoriesAreNeitherListedNorCandidates(api, admin);
        }
    }

    // R1-10
    @Test
    @Tag("regression")
    void oneRequestUsesOneDateForTheCandidatesAndThePriceAcrossMidnight() throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
            var product = api.activeProduct(admin, id(api.category(admin)), "100.00");
            api.discount(admin, "PRODUCT", id(product), "PERCENTAGE", "25", TODAY, TODAY);
            var calendar = api.application().bean(MovableDiscountCalendar.Calendar.class);

            calendar.advanceAfterFirstRead(TODAY, TODAY.plusDays(1));
            var offers = offers(api);

            assertThat(offerIds(offers)).containsExactly(product.get("id"));
            assertThat(saving(offers, product)).isEqualTo("25.00");
            assertThat(offers(api)).as("the next request is after midnight").isEmpty();
        }
    }

    private static void categoryDiscountListsEveryProduct(DiscountTestApi api, CatalogTestApi.Actor admin)
            throws Exception {
        var category = api.category(admin);
        var x = api.activeProduct(admin, id(category), "50.00");
        var y = api.activeProduct(admin, id(category), "80.00");
        var discount = api.discount(admin, "CATEGORY", id(category), "PERCENTAGE", "10", TODAY, null);

        var offers = offers(api);

        assertThat(offers).as("category Discount").hasSize(2);
        assertThat(saving(offers, x)).isEqualTo("5.00");
        assertThat(saving(offers, y)).isEqualTo("8.00");
        assertThat(offers).allSatisfy(card -> assertThat(object(object(card.get("price")).get("discount")))
                .containsEntry("targetType", "CATEGORY"));
        endAndExpectNothing(api, admin, discount);
    }

    private static void aDeactivatedProductIsNotListedButKeepsItsDiscount(DiscountTestApi api,
            CatalogTestApi.Actor admin) throws Exception {
        var product = api.activeProduct(admin, id(api.category(admin)), "100.00");
        var discount = api.discount(admin, "PRODUCT", id(product), "PERCENTAGE", "20", TODAY, null);
        assertThat(offerIds(offers(api))).containsExactly(product.get("id"));

        product = api.edit(admin, product, Map.of("active", false));

        assertThat(offers(api)).as("inactive Product").isEmpty();
        assertThat(candidateIds(api, TODAY)).isEmpty();
        assertThat(items(api.list(admin, "ACTIVE", 20), "items")).extracting(row -> row.get("id"))
                .containsExactly(discount.get("id"));
        api.edit(admin, product, Map.of("active", true));
        assertThat(offerIds(offers(api))).containsExactly(product.get("id"));
        endAndExpectNothing(api, admin, discount);
    }

    private static void anUnpricedDraftIsNeverListed(DiscountTestApi api, CatalogTestApi.Actor admin)
            throws Exception {
        var category = api.category(admin);
        var unpriced = draft(api, admin, "EQUIPMENT", id(category), Map.of());
        var priced = api.activeProduct(admin, id(category), "100.00");
        var discount = api.discount(admin, "CATEGORY", id(category), "PERCENTAGE", "10", TODAY, null);

        assertThat(offerIds(offers(api))).as("unpriced draft").containsExactly(priced.get("id"));
        assertThat(candidateIds(api, TODAY)).containsExactly(priced.get("id"))
                .doesNotContain(unpriced.get("id"));
        endAndExpectNothing(api, admin, discount);
    }

    private static void aDeactivatedCategoryKeepsItsProductsListed(DiscountTestApi api, CatalogTestApi.Actor admin)
            throws Exception {
        var category = api.category(admin);
        var product = api.activeProduct(admin, id(category), "100.00");
        var discount = api.discount(admin, "CATEGORY", id(category), "PERCENTAGE", "10", TODAY, null);

        categoryActive(api, admin, category, false);

        assertThat(items(ok(api, "/api/categories"), "categories")).extracting(row -> row.get("id"))
                .doesNotContain(category.get("id"));
        var offers = offers(api);
        assertThat(offerIds(offers)).as("deactivated Category").containsExactly(product.get("id"));
        assertThat(object(offers.getFirst().get("price"))).containsEntry("saving", "10.00")
                .containsEntry("discount", Map.of("targetType", "CATEGORY", "kind", "PERCENTAGE", "value", "10"));
        endAndExpectNothing(api, admin, discount);
    }

    private static void aDiscountThatDoesNotApplyListsNothing(DiscountTestApi api, CatalogTestApi.Actor admin)
            throws Exception {
        var category = api.category(admin);
        var tooCheap = api.activeProduct(admin, id(category), "40.00");
        var applies = api.activeProduct(admin, id(category), "200.00");
        var discount = api.discount(admin, "CATEGORY", id(category), "FLAT", "50.00", TODAY, null);

        var offers = offers(api);

        assertThat(offerIds(offers)).as("Discount at or above the price").containsExactly(applies.get("id"));
        assertThat(saving(offers, applies)).isEqualTo("50.00");
        assertThat(candidateIds(api, TODAY)).as("both are candidates; CurrentPrices decides")
                .containsExactlyInAnyOrder(tooCheap.get("id"), applies.get("id"));
        assertThat(priceRoute(api, tooCheap.get("id"))).containsEntry("discount", null)
                .containsEntry("saving", "0.00");
        endAndExpectNothing(api, admin, discount);
    }

    private static void siblingsAndOtherCategoriesAreNeitherListedNorCandidates(DiscountTestApi api,
            CatalogTestApi.Actor admin) throws Exception {
        var undiscountedCategory = api.category(admin);
        var product = api.activeProduct(admin, id(undiscountedCategory), "100.00");
        api.activeProduct(admin, id(undiscountedCategory), "100.00");
        var discountedCategory = api.category(admin);
        var inCategory = api.activeProduct(admin, id(discountedCategory), "100.00");
        api.activeProduct(admin, id(api.category(admin)), "100.00");
        var onProduct = api.discount(admin, "PRODUCT", id(product), "PERCENTAGE", "15", TODAY, null);
        var onCategory = api.discount(admin, "CATEGORY", id(discountedCategory), "PERCENTAGE", "10", TODAY, null);

        assertThat(offerIds(offers(api))).as("sibling and other Category")
                .containsExactly(product.get("id"), inCategory.get("id"));
        assertThat(candidateIds(api, TODAY)).as("candidates: no sibling, no other Category")
                .containsExactlyInAnyOrder(product.get("id"), inCategory.get("id"));
        api.end(admin, onProduct);
        endAndExpectNothing(api, admin, onCategory);
    }

    private static void endAndExpectNothing(DiscountTestApi api, CatalogTestApi.Actor admin,
            Map<String, Object> discount) throws Exception {
        api.end(admin, discount);
        assertThat(offers(api)).as("after the Discount ended").isEmpty();
        assertThat(candidateIds(api, TODAY)).as("an ended Discount makes no candidate").isEmpty();
    }

    /** The category card, the details and the price route all show {@code expected} for this Product. */
    private static void assertEveryRead(DiscountTestApi api, Map<String, Object> category,
            Map<String, Object> product, Map<String, Object> expected, String day) throws Exception {
        assertThat(priceRoute(api, product.get("id"))).as("price route %s", day).isEqualTo(expected);
        assertThat(object(PublicCatalogIT.details(api, product).get("price"))).as("details %s", day)
                .isEqualTo(expected);
        assertThat(object(categoryCard(api, category, product).get("price"))).as("category page %s", day)
                .isEqualTo(expected);
        offers(api).stream().filter(card -> card.get("id").equals(product.get("id")))
                .forEach(card -> assertThat(object(card.get("price"))).as("offers %s", day).isEqualTo(expected));
    }

    private static List<Map<String, Object>> offers(DiscountTestApi api) throws Exception {
        var body = ok(api, PATH);
        assertThat(body.keySet()).containsExactly("items");
        return items(body, "items");
    }

    private static List<Object> offerIds(List<Map<String, Object>> offers) {
        return offers.stream().map(card -> card.get("id")).toList();
    }

    private static List<Object> savings(List<Map<String, Object>> offers) {
        return offers.stream().map(card -> object(card.get("price")).get("saving")).toList();
    }

    private static String saving(List<Map<String, Object>> offers, Map<String, Object> product) {
        return offers.stream().filter(card -> card.get("id").equals(product.get("id"))).findFirst()
                .map(card -> (String) object(card.get("price")).get("saving")).orElseThrow();
    }

    /** The candidate query's own result on the real database, as id text. */
    private static Set<Object> candidateIds(DiscountTestApi api, LocalDate today) {
        return api.application().bean(ProductRepository.class).findDiscountCandidates(today).stream()
                .map(product -> (Object) product.id().toString()).collect(Collectors.toSet());
    }

    private static Map<String, Object> categoryCard(DiscountTestApi api, Map<String, Object> category,
            Map<String, Object> product) throws Exception {
        return items(ok(api, "/api/categories/" + category.get("id") + "/products"), "items").stream()
                .filter(card -> card.get("id").equals(product.get("id"))).findFirst().orElseThrow();
    }

    private static Map<String, Object> named(DiscountTestApi api, CatalogTestApi.Actor admin,
            Map<String, Object> category, String name, String sellingPrice) throws Exception {
        return listed(api, admin, "EQUIPMENT", id(category), Map.of("name", name), sellingPrice);
    }
}
