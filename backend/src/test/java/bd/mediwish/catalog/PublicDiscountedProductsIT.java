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
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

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
import static bd.mediwish.catalog.PublicCatalogIT.ok;
import static bd.mediwish.catalog.PublicCatalogIT.priceRoute;
import static bd.mediwish.catalog.PublicCatalogIT.publicImage;
import static bd.mediwish.catalog.PublicCatalogIT.read;
import static bd.mediwish.catalog.PublicCatalogIT.token;
import static bd.mediwish.testsupport.ApiAssertions.json;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 18 homepage offers over real HTTP and PostgreSQL. Each test starts its own isolated schema, so the cap of 5
 * and the empty case are fully controlled. The harness checks {@code Cache-Control: no-store} and {@code X-Request-ID}
 * on every response. Because the service drops candidates without an applied Discount, an over-inclusive candidate
 * query is invisible over HTTP; {@link #candidateIds} asserts the query's own result where that matters.
 */
@Tag("integration")
@ExtendWith(OutputCaptureExtension.class)
class PublicDiscountedProductsIT {
    private static final String PATH = "/api/discounted-products";
    // The frontend reads public JSON with readJsonResponse(response, 256 * 1024).
    private static final int FRONTEND_READ_LIMIT = 262_144;

    // I1-01
    @Test
    void emptyCatalogAnswersOkWithAnEmptyItemsList() throws Exception {
        try (var api = DiscountTestApi.start()) {
            var response = read(api, PATH);
            assertThat(response.statusCode()).isEqualTo(200);
            assertThat(response.body()).isEqualTo("{\"items\":[]}");
        }
    }

    // I1-02
    @Test
    void discountedCardHasTheSharedCardShapeAndTheSamePriceEverywhere() throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
            var category = api.category(admin);
            var product = api.activeProduct(admin, id(category), "100.00");
            api.discount(admin, "PRODUCT", id(product), "PERCENTAGE", "30", TODAY, null);

            var offers = offers(api);

            assertThat(offers).hasSize(1);
            var card = offers.getFirst();
            assertCardShape(card);
            assertThat(card.keySet()).containsExactlyInAnyOrderElementsOf(CARD_KEYS);
            var price = object(card.get("price"));
            assertThat(price.keySet()).containsExactlyInAnyOrderElementsOf(PRICE_KEYS);
            assertThat(object(price.get("discount")).keySet()).containsExactlyInAnyOrderElementsOf(DISCOUNT_KEYS);
            assertThat(card).containsEntry("id", product.get("id"));
            assertThat(price).containsEntry("sellingPrice", "100.00").containsEntry("price", "70.00")
                    .containsEntry("saving", "30.00")
                    .containsEntry("discount", Map.of("targetType", "PRODUCT", "kind", "PERCENTAGE", "value", "30"));
            assertThat(price).isEqualTo(priceRoute(api, product.get("id")));
            assertThat(card).isEqualTo(categoryCard(api, category, product));
        }
    }

    // I1-03
    @Test
    void mainImageMatchesTheCategoryCardAndAMissingImageIsNull() throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
            var category = api.category(admin);
            var pictured = api.activeProduct(admin, id(category), "100.00");
            var plain = api.activeProduct(admin, id(category), "100.00");
            var upload = image(api, admin, pictured.get("id"), ProductImageTestApi.png(2, 2), "Front");
            api.discount(admin, "PRODUCT", id(pictured), "PERCENTAGE", "20", TODAY, null);
            api.discount(admin, "PRODUCT", id(plain), "PERCENTAGE", "10", TODAY, null);

            var offers = offers(api);

            assertThat(offerIds(offers)).containsExactly(pictured.get("id"), plain.get("id"));
            assertThat(offers.getFirst().get("image")).isEqualTo(publicImage(upload))
                    .isEqualTo(categoryCard(api, category, pictured).get("image"));
            assertThat(offers.get(1).get("image")).isNull();
        }
    }

    // I1-04
    @Test
    void categoryDiscountListsEveryProductOfTheCategory() throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
            var category = api.category(admin);
            var x = api.activeProduct(admin, id(category), "50.00");
            var y = api.activeProduct(admin, id(category), "80.00");
            api.discount(admin, "CATEGORY", id(category), "PERCENTAGE", "10", TODAY, null);

            var offers = offers(api);

            assertThat(offers).hasSize(2);
            assertThat(saving(offers, x)).isEqualTo("5.00");
            assertThat(saving(offers, y)).isEqualTo("8.00");
            assertThat(offers).allSatisfy(card -> assertThat(object(object(card.get("price")).get("discount")))
                    .containsEntry("targetType", "CATEGORY"));
        }
    }

    // I1-05, I1-06, I1-07, I1-08
    @Test
    void theDiscountWindowIsInclusiveOnBothEnds() throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
            var product = api.activeProduct(admin, id(api.category(admin)), "100.00");
            api.discount(admin, "PRODUCT", id(product), "PERCENTAGE", "20", TODAY.plusDays(1), TODAY.plusDays(3));

            assertThat(offers(api)).as("I1-05 before start").isEmpty();
            assertThat(candidateIds(api, TODAY)).as("I1-05 no candidate before start").isEmpty();
            api.today(TODAY.plusDays(1));
            var onStart = offers(api);
            assertThat(offerIds(onStart)).as("I1-06 on start date").containsExactly(product.get("id"));
            assertThat(saving(onStart, product)).as("I1-06 saving").isEqualTo("20.00");
            api.today(TODAY.plusDays(3));
            assertThat(offerIds(offers(api))).as("I1-07 on end date").containsExactly(product.get("id"));
            api.today(TODAY.plusDays(4));
            assertThat(offers(api)).as("I1-08 day after end").isEmpty();
            assertThat(candidateIds(api, TODAY.plusDays(4))).as("I1-08 no candidate after end").isEmpty();
        }
    }

    // I1-09
    @Test
    void statementCountIsIndependentOfTheCandidateAndCategoryCountAndThePayloadStaysSmall() throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
            var statistics = api.application().bean(EntityManagerFactory.class)
                    .unwrap(SessionFactory.class).getStatistics();
            statistics.setStatisticsEnabled(true);
            offers(api);

            statistics.clear();
            assertThat(offers(api)).isEmpty();
            long empty = statistics.getPrepareStatementCount();

            var categories = List.of(api.category(admin), api.category(admin), api.category(admin));
            var created = new ArrayList<Map<String, Object>>();
            created.add(discounted(api, admin, categories.getFirst(), "10"));
            statistics.clear();
            assertThat(offers(api)).hasSize(1);
            long one = statistics.getPrepareStatementCount();

            // Percentages 11..21 spread over three Categories; the top 5 are 21, 20, 19, 18, 17.
            for (int i = 0; i < 11; i++) {
                created.add(discounted(api, admin, categories.get(i % 3), Integer.toString(11 + i)));
            }
            statistics.clear();
            var response = read(api, PATH);
            long twelve = statistics.getPrepareStatementCount();
            assertThat(response.statusCode()).isEqualTo(200);
            int bytes = response.body().getBytes(StandardCharsets.UTF_8).length;
            var top = items(json(response), "items");
            assertThat(offerIds(top)).containsExactly(created.get(11).get("id"), created.get(10).get("id"),
                    created.get(9).get("id"), created.get(8).get("id"), created.get(7).get("id"));
            assertThat(top).extracting(card -> object(card.get("price")).get("saving"))
                    .containsExactly("21.00", "20.00", "19.00", "18.00", "17.00");
            assertThat(top).allSatisfy(card -> assertThat(card.get("image")).isNotNull());

            assertThat(empty).as("no candidates: one statement").isEqualTo(1);
            assertThat(one).as("one offer: candidates, discounts, images").isEqualTo(3);
            assertThat(twelve).as("twelve candidates in three Categories cost the same as one").isEqualTo(3);
            // Smoke check only: five minimum-size cards are far below the limit by construction.
            assertThat(bytes).isLessThan(FRONTEND_READ_LIMIT);
            System.out.printf("T18 SQL counts: one=%d twelve=%d empty=%d bytes=%d%n", one, twelve, empty, bytes);
        }
    }

    // I1-10
    @Test
    void anEndedDiscountDisappearsOnTheNextRequestAndIsNoLongerACandidate() throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
            var product = api.activeProduct(admin, id(api.category(admin)), "100.00");
            var discount = api.discount(admin, "PRODUCT", id(product), "PERCENTAGE", "30", TODAY, null);
            assertThat(offerIds(offers(api))).containsExactly(product.get("id"));
            assertThat(candidateIds(api, TODAY)).containsExactly(product.get("id"));

            api.end(admin, discount);

            assertThat(offers(api)).isEmpty();
            assertThat(candidateIds(api, TODAY)).as("an ended Discount makes no candidate").isEmpty();
        }
    }

    // I1-11 (review finding #3): an open-ended Discount, and the Product/Category correlation of the candidate query.
    @Test
    void anOpenEndedDiscountStaysListedAndOnlyItsTargetsAreCandidates() throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
            var undiscountedCategory = api.category(admin);
            var product = api.activeProduct(admin, id(undiscountedCategory), "100.00");
            api.activeProduct(admin, id(undiscountedCategory), "100.00");
            var discountedCategory = api.category(admin);
            var inCategory = api.activeProduct(admin, id(discountedCategory), "100.00");
            api.activeProduct(admin, id(api.category(admin)), "100.00");
            api.discount(admin, "PRODUCT", id(product), "PERCENTAGE", "15", TODAY, null);
            api.discount(admin, "CATEGORY", id(discountedCategory), "PERCENTAGE", "10", TODAY, null);

            for (LocalDate day : List.of(TODAY, TODAY.plusDays(365))) {
                api.today(day);
                assertThat(offerIds(offers(api))).as("offers on %s", day)
                        .containsExactly(product.get("id"), inCategory.get("id"));
                assertThat(candidateIds(api, day)).as("candidates on %s: no sibling, no other Category", day)
                        .containsExactlyInAnyOrder(product.get("id"), inCategory.get("id"));
            }
        }
    }

    // R1-01
    @Test
    @Tag("regression")
    void productAndCategoryDiscountsNeverStackAndTheGreaterSavingWins() throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
            var smallCategory = api.category(admin);
            var productWins = api.activeProduct(admin, id(smallCategory), "200.00");
            api.discount(admin, "CATEGORY", id(smallCategory), "PERCENTAGE", "10", TODAY, null);
            api.discount(admin, "PRODUCT", id(productWins), "FLAT", "50.00", TODAY, null);
            var largeCategory = api.category(admin);
            var categoryWins = api.activeProduct(admin, id(largeCategory), "200.00");
            api.discount(admin, "CATEGORY", id(largeCategory), "PERCENTAGE", "40", TODAY, null);
            api.discount(admin, "PRODUCT", id(categoryWins), "FLAT", "50.00", TODAY, null);

            var offers = offers(api);

            assertThat(offerIds(offers)).containsExactly(categoryWins.get("id"), productWins.get("id"));
            assertThat(object(offers.get(1).get("price"))).containsEntry("saving", "50.00")
                    .containsEntry("price", "150.00")
                    .containsEntry("discount", Map.of("targetType", "PRODUCT", "kind", "FLAT", "value", "50.00"));
            assertThat(object(offers.getFirst().get("price"))).containsEntry("saving", "80.00")
                    .containsEntry("price", "120.00")
                    .containsEntry("discount", Map.of("targetType", "CATEGORY", "kind", "PERCENTAGE", "value", "40"));
        }
    }

    // R1-02
    @Test
    @Tag("regression")
    void aDeactivatedProductIsNotListedButKeepsItsDiscount() throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
            var product = api.activeProduct(admin, id(api.category(admin)), "100.00");
            var discount = api.discount(admin, "PRODUCT", id(product), "PERCENTAGE", "20", TODAY, null);
            assertThat(offerIds(offers(api))).containsExactly(product.get("id"));

            product = api.edit(admin, product, Map.of("active", false));

            assertThat(offers(api)).isEmpty();
            assertThat(candidateIds(api, TODAY)).isEmpty();
            assertThat(items(api.list(admin, "ACTIVE", 20), "items")).extracting(row -> row.get("id"))
                    .containsExactly(discount.get("id"));
            api.edit(admin, product, Map.of("active", true));
            assertThat(offerIds(offers(api))).containsExactly(product.get("id"));
        }
    }

    // R1-03
    @Test
    @Tag("regression")
    void anUnpricedDraftIsNeverListedEvenUnderACategoryDiscount() throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
            var category = api.category(admin);
            var unpriced = draft(api, admin, "EQUIPMENT", id(category), Map.of());
            var priced = api.activeProduct(admin, id(category), "100.00");
            api.discount(admin, "CATEGORY", id(category), "PERCENTAGE", "10", TODAY, null);

            assertThat(offerIds(offers(api))).containsExactly(priced.get("id"));
            assertThat(candidateIds(api, TODAY)).containsExactly(priced.get("id"))
                    .doesNotContain(unpriced.get("id"));
        }
    }

    // R1-04
    @Test
    @Tag("regression")
    void productsOfADeactivatedCategoryStayListedWithTheCategoryDiscount() throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
            var category = api.category(admin);
            var product = api.activeProduct(admin, id(category), "100.00");
            api.discount(admin, "CATEGORY", id(category), "PERCENTAGE", "10", TODAY, null);

            categoryActive(api, admin, category, false);

            assertThat(items(ok(api, "/api/categories"), "categories")).extracting(row -> row.get("id"))
                    .doesNotContain(category.get("id"));
            var offers = offers(api);
            assertThat(offerIds(offers)).containsExactly(product.get("id"));
            assertThat(object(offers.getFirst().get("price"))).containsEntry("saving", "10.00")
                    .containsEntry("discount", Map.of("targetType", "CATEGORY", "kind", "PERCENTAGE", "value", "10"));
        }
    }

    // R1-05
    @Test
    @Tag("regression")
    void equalSavingsAreOrderedByNameIgnoringCaseThenByIdText() throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
            var category = api.category(admin);
            // "Beta" sorts before "alpha" case-sensitively, so only a case-insensitive name key passes.
            var beta = named(api, admin, category, "Beta");
            var upperAlpha = named(api, admin, category, "Alpha");
            var lowerAlpha = named(api, admin, category, "alpha");
            for (var product : List.of(beta, upperAlpha, lowerAlpha)) {
                api.discount(admin, "PRODUCT", id(product), "PERCENTAGE", "10", TODAY, null);
            }
            var alphas = new ArrayList<>(List.of((String) upperAlpha.get("id"), (String) lowerAlpha.get("id")));
            alphas.sort(null);

            assertThat(offerIds(offers(api))).containsExactly(alphas.get(0), alphas.get(1), beta.get("id"));
        }
    }

    // R1-06
    @Test
    @Tag("regression")
    void onlyTheFiveBiggestSavingsAreListedAndEndingOneAdmitsTheSixth() throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
            var category = api.category(admin);
            var discounts = new ArrayList<Map<String, Object>>();
            for (int percent = 10; percent <= 60; percent += 10) {
                var product = api.activeProduct(admin, id(category), "100.00");
                discounts.add(api.discount(admin, "PRODUCT", id(product), "PERCENTAGE", Integer.toString(percent),
                        TODAY, null));
            }

            assertThat(savings(offers(api))).containsExactly("60.00", "50.00", "40.00", "30.00", "20.00");
            api.end(admin, discounts.getLast());
            assertThat(savings(offers(api))).containsExactly("50.00", "40.00", "30.00", "20.00", "10.00");
        }
    }

    // R1-07
    @Test
    @Tag("regression")
    void flatAndPercentageDiscountsAreRankedBySavingShareNotAmount() throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
            var category = api.category(admin);
            var flat = api.activeProduct(admin, id(category), "1000.00");
            var percentage = api.activeProduct(admin, id(category), "50.00");
            api.discount(admin, "PRODUCT", id(flat), "FLAT", "100.00", TODAY, null);
            api.discount(admin, "PRODUCT", id(percentage), "PERCENTAGE", "20", TODAY, null);

            var offers = offers(api);

            assertThat(offerIds(offers)).containsExactly(percentage.get("id"), flat.get("id"));
            assertThat(savings(offers)).containsExactly("10.00", "100.00");
        }
    }

    // R1-08
    @Test
    @Tag("regression")
    void aDateActiveDiscountThatDoesNotApplyListsNothingForThatProduct() throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
            var category = api.category(admin);
            var tooCheap = api.activeProduct(admin, id(category), "40.00");
            var applies = api.activeProduct(admin, id(category), "200.00");
            api.discount(admin, "CATEGORY", id(category), "FLAT", "50.00", TODAY, null);

            var offers = offers(api);

            assertThat(offerIds(offers)).containsExactly(applies.get("id"));
            assertThat(saving(offers, applies)).isEqualTo("50.00");
            assertThat(candidateIds(api, TODAY)).as("both are candidates; CurrentPrices decides")
                    .containsExactlyInAnyOrder(tooCheap.get("id"), applies.get("id"));
            assertThat(priceRoute(api, tooCheap.get("id"))).containsEntry("discount", null)
                    .containsEntry("saving", "0.00");
        }
    }

    // R1-09
    @Test
    @Tag("regression")
    @Tag("security")
    void theReadIsAnonymousGetOnlyAndExposesNoStaffFieldOrLogEntry(CapturedOutput output) throws Exception {
        try (var api = DiscountTestApi.start()) {
            var admin = api.actor("ADMIN");
            var category = api.category(admin);
            String prefix = "Offer " + token() + " ";
            var first = named(api, admin, category, prefix + "one");
            var second = named(api, admin, category, prefix + "two");
            api.discount(admin, "PRODUCT", id(first), "PERCENTAGE", "20", TODAY, null);
            api.discount(admin, "PRODUCT", id(second), "PERCENTAGE", "10", TODAY, null);

            var anonymous = read(api, PATH);
            var invalidBearer = PublicCatalogIT.checked(api.application().send("GET", PATH,
                    Map.of("Authorization", "Bearer not-a-token"), null));
            assertThat(anonymous.statusCode()).isEqualTo(200);
            assertThat(invalidBearer.statusCode()).isEqualTo(200);
            assertThat(invalidBearer.body()).isEqualTo(anonymous.body());
            for (String method : List.of("POST", "PUT", "DELETE")) {
                assertThat(api.application().send(method, PATH, Map.of(), null).statusCode()).as(method)
                        .isEqualTo(403);
            }
            var offers = items(json(anonymous), "items");
            assertThat(offerIds(offers)).containsExactly(first.get("id"), second.get("id"));
            for (var card : offers) {
                assertThat(card.keySet()).containsExactlyInAnyOrderElementsOf(CARD_KEYS);
                assertThat(object(card.get("price")).keySet()).containsExactlyInAnyOrderElementsOf(PRICE_KEYS);
                assertThat(object(object(card.get("price")).get("discount")).keySet())
                        .containsExactlyInAnyOrderElementsOf(DISCOUNT_KEYS);
            }
            // Positive control: request logging reached the captured output, so the omission check is meaningful.
            assertThat(output.getAll()).contains("\"message\":\"HTTP response status=200");
            ApiAssertions.assertOmits("captured output", output.getAll(), List.of(prefix,
                    (String) first.get("id"), (String) second.get("id")));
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
            Map<String, Object> category, String name) throws Exception {
        return listed(api, admin, "EQUIPMENT", id(category), Map.of("name", name), "100.00");
    }

    /** One listed Product with a main image and a running Product Discount of {@code percent}. */
    private static Map<String, Object> discounted(DiscountTestApi api, CatalogTestApi.Actor admin,
            Map<String, Object> category, String percent) throws Exception {
        var product = api.activeProduct(admin, id(category), "100.00");
        image(api, admin, product.get("id"), ProductImageTestApi.png(2, 2), "Offer " + percent);
        api.discount(admin, "PRODUCT", id(product), "PERCENTAGE", percent, TODAY, null);
        return product;
    }
}
