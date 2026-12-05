package bd.mediwish.catalog;

import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

import java.lang.reflect.RecordComponent;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** Exact cart line and summary money and the explicit-null UNAVAILABLE shape (Ticket 23 U-B11 to U-B15). */
class PublicCartViewsTest {
    private static final LocalDate TODAY = LocalDate.of(2026, 12, 4);
    private final JsonMapper json = JsonMapper.builder().build();

    // U-B11
    @Test
    void lineMoneyIsThePerUnitValueTimesTheQuantityExactly() {
        var cheapest = PublicCartViews.line(request(99), card(), price("0.01", "0.01", "0.00"));
        assertThat(cheapest.lineTotal()).isEqualTo("0.99");
        assertThat(cheapest.lineSaving()).isEqualTo("0.00");

        var dearest = PublicCartViews.line(request(99), card(), price("9999999.99", "9999999.99", "0.00"));
        assertThat(dearest.lineTotal()).isEqualTo("989999999.01");

        var discounted = PublicCartViews.line(request(7), card(), price("120.00", "108.00", "12.00"));
        assertThat(discounted.lineTotal()).isEqualTo("756.00");
        assertThat(discounted.lineSaving()).isEqualTo("84.00");
    }

    // U-B12
    @Test
    void theRoundedPerUnitSavingIsMultipliedNeverRecomputedOnTheLineTotal() {
        // PriceCalculator: 33.33 x 10 % = 3.333 -> 3.33 (HALF_UP) per unit, price 30.00.
        var line = PublicCartViews.line(request(3), card(), price("33.33", "30.00", "3.33"));

        assertThat(line.lineTotal()).isEqualTo("90.00");
        assertThat(line.lineSaving()).isEqualTo("9.99");
        assertThat(new BigDecimal(line.lineTotal()).add(new BigDecimal(line.lineSaving())))
                .isEqualByComparingTo(new BigDecimal("33.33").multiply(BigDecimal.valueOf(3)));
    }

    // U-B13
    @Test
    void theSummaryMayExceedTheSevenDigitMoneyLimit() {
        var lines = new ArrayList<PublicCartLine>();
        for (int i = 0; i < PublicCartRequests.MAX_LINES; i++) {
            lines.add(PublicCartViews.line(request(UUID.randomUUID(), 99), card(),
                    price("9999999.99", "9999999.99", "0.00")));
        }

        var summary = PublicCartViews.summary(lines);

        assertThat(summary.items()).isEqualTo("49499999950.50");
        assertThat(summary.saving()).isEqualTo("0.00");
        assertThat(summary.availableLines()).isEqualTo(50);
        assertThat(summary.unavailableLines()).isZero();
    }

    // U-B14
    @Test
    void theSummarySumsAvailableLinesOnlyAndAnEmptyCartIsZero() {
        var lines = List.of(PublicCartViews.line(request(2), card(), price("120.00", "108.00", "12.00")),
                PublicCartViews.unavailable(request(UUID.randomUUID(), 5)),
                PublicCartViews.line(request(UUID.randomUUID(), 3), card(), price("33.33", "30.00", "3.33")));

        assertThat(PublicCartViews.summary(lines)).isEqualTo(new PublicCartSummary("306.00", "33.99", 2, 1));
        assertThat(PublicCartViews.summary(List.of())).isEqualTo(new PublicCartSummary("0.00", "0.00", 0, 0));
        assertThat(PublicCartViews.summary(List.of(PublicCartViews.unavailable(request(1)))))
                .isEqualTo(new PublicCartSummary("0.00", "0.00", 0, 1));
    }

    // U-B15
    @Test
    void unavailableLinesCarryExplicitNullsMoneyHasScaleTwoAndIdsAreLowerCase() throws Exception {
        UUID id = UUID.fromString("6F0C1F0E-3D0B-4C58-9D3A-0D7A2F6F5A11".toLowerCase(Locale.ROOT));
        var unavailable = PublicCartViews.unavailable(new PublicCartRequests.Line(
                UUID.fromString("6F0C1F0E-3D0B-4C58-9D3A-0D7A2F6F5A11"), 4));
        assertThat(unavailable).isEqualTo(new PublicCartLine(id, 4, PublicCartLine.Status.UNAVAILABLE, null, null,
                null, null));

        var quote = new PublicCartQuote(List.of(unavailable), PublicCartViews.summary(List.of(unavailable)), TODAY);
        assertThat(json.readTree(json.writeValueAsString(quote))).isEqualTo(json.readTree(
                "{\"lines\":[{\"productId\":\"6f0c1f0e-3d0b-4c58-9d3a-0d7a2f6f5a11\",\"quantity\":4,"
                        + "\"status\":\"UNAVAILABLE\",\"product\":null,\"price\":null,\"lineTotal\":null,"
                        + "\"lineSaving\":null}],"
                        + "\"summary\":{\"items\":\"0.00\",\"saving\":\"0.00\",\"availableLines\":0,"
                        + "\"unavailableLines\":1},\"pricedOn\":\"2026-12-04\"}"));

        assertThat(PublicCartViews.money(new BigDecimal("5"))).isEqualTo("5.00");
        assertThat(PublicCartViews.money(new BigDecimal("0.0"))).isEqualTo("0.00");
        assertThat(PublicCartViews.money(new BigDecimal("1E+3"))).isEqualTo("1000.00");

        assertThat(Arrays.stream(PublicCartProduct.class.getRecordComponents()).map(RecordComponent::getName))
                .containsExactly("name", "genericName", "saleUnit", "image");
    }

    @Test
    void anAvailableLineMapsTheCardWithoutItsIdAndKeepsTheCardPriceView() throws Exception {
        var image = new PublicCatalogImage("/api/public/product-images/x.png", "Front", 3, 2);
        UUID id = UUID.randomUUID();
        var effective = new EffectivePrice(id, Money.parse("30.00"), Money.parse("32.00"), Money.parse("27.00"),
                new BigDecimal("3.00"), UUID.randomUUID(), DiscountTargetType.PRODUCT, DiscountKind.PERCENTAGE,
                new BigDecimal("10.00"), TODAY);
        var view = PublicCatalogViews.price(effective);
        var card = new PublicProductCard(id, "Cetrizol 10", "Cetirizine", "Strip of 10 tablets", image, view);

        var line = PublicCartViews.line(new PublicCartRequests.Line(id, 1), card, effective);

        assertThat(line).isEqualTo(new PublicCartLine(id, 1, PublicCartLine.Status.AVAILABLE,
                new PublicCartProduct("Cetrizol 10", "Cetirizine", "Strip of 10 tablets", image), view, "27.00", "3.00"));
        assertThat(json.readTree(json.writeValueAsString(line))).isEqualTo(json.readTree(
                "{\"productId\":\"" + id + "\",\"quantity\":1,\"status\":\"AVAILABLE\","
                        + "\"product\":{\"name\":\"Cetrizol 10\",\"genericName\":\"Cetirizine\","
                        + "\"saleUnit\":\"Strip of 10 tablets\",\"image\":{\"url\":\"/api/public/product-images/x.png\","
                        + "\"altText\":\"Front\",\"width\":3,\"height\":2}},"
                        + "\"price\":{\"sellingPrice\":\"30.00\",\"mrp\":\"32.00\",\"price\":\"27.00\",\"saving\":\"3.00\","
                        + "\"discount\":{\"targetType\":\"PRODUCT\",\"kind\":\"PERCENTAGE\",\"value\":\"10\"}},"
                        + "\"lineTotal\":\"27.00\",\"lineSaving\":\"3.00\"}"));
    }

    // U-B22 (views half): line money comes from EffectivePrice, never from the card's strings.
    @Test
    void lineMoneyIgnoresTheCardStrings() {
        var misleading = new PublicProductCard(UUID.randomUUID(), "Name", null, "Box", null,
                new PublicPriceView("1.00", null, "1.00", "0.00", null));

        var line = PublicCartViews.line(request(2), misleading, price("50.00", "45.00", "5.00"));

        assertThat(line.lineTotal()).isEqualTo("90.00");
        assertThat(line.lineSaving()).isEqualTo("10.00");
    }

    private static PublicCartRequests.Line request(int quantity) {
        return request(UUID.fromString("6f0c1f0e-3d0b-4c58-9d3a-0d7a2f6f5a11"), quantity);
    }

    private static PublicCartRequests.Line request(UUID id, int quantity) {
        return new PublicCartRequests.Line(id, quantity);
    }

    private static PublicProductCard card() {
        return new PublicProductCard(UUID.randomUUID(), "Synthetic", null, "Strip of 10", null,
                new PublicPriceView("0.00", null, "0.00", "0.00", null));
    }

    private static EffectivePrice price(String selling, String price, String saving) {
        return new EffectivePrice(UUID.randomUUID(), Money.parse(selling), null, Money.parse(price),
                new BigDecimal(saving), null, null, null, null, TODAY);
    }
}
