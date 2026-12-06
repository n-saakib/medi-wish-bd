package bd.mediwish.order;

import bd.mediwish.catalog.DiscountKind;
import bd.mediwish.catalog.DiscountTargetType;
import bd.mediwish.catalog.EffectivePrice;
import bd.mediwish.catalog.Money;
import bd.mediwish.catalog.Product;
import bd.mediwish.catalog.ProductRules;
import bd.mediwish.catalog.PublicCartRequests.Line;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** Ticket 25 U-B6 to U-B9: pure Order pricing from one snapshot (E8, E10). */
class CheckoutPricingTest {
    private static final LocalDate TODAY = LocalDate.of(2026, 12, 6);
    private static final BigDecimal FEE = new BigDecimal("17.25");
    private final UUID a = UUID.randomUUID();
    private final UUID b = UUID.randomUUID();
    private final UUID c = UUID.randomUUID();
    private final UUID productDiscount = UUID.randomUUID();
    private final UUID categoryDiscount = UUID.randomUUID();

    // U-B6, U-B9
    @Test
    void linesCopyEveryPriceDiscountAndProductValueInRequestOrder() {
        var products = List.of(product(a, "Napa", "Paracetamol", "Strip", false),
                product(b, "Seclo", null, "Box", true), product(c, "Bandage", null, "Piece", false));
        var prices = Map.of(
                a, new EffectivePrice(a, Money.parse("30.00"), Money.parse("32.00"), Money.parse("27.00"),
                        new BigDecimal("3.00"), productDiscount, DiscountTargetType.PRODUCT, DiscountKind.PERCENTAGE,
                        new BigDecimal("10"), TODAY),
                b, new EffectivePrice(b, Money.parse("135.00"), null, Money.parse("130.00"), new BigDecimal("5.00"),
                        categoryDiscount, DiscountTargetType.CATEGORY, DiscountKind.FLAT, new BigDecimal("5.00"), TODAY),
                c, plain(c, "10.00"));

        var priced = CheckoutPricing.price(List.of(new Line(c, 1), new Line(a, 2), new Line(b, 1)), products, prices, FEE,
                new BigDecimal("211.25"));

        assertThat(priced.lines()).extracting(CheckoutPricing.LineSnapshot::item).containsExactly(
                new CatalogItemRef(CatalogItemType.PRODUCT, c), new CatalogItemRef(CatalogItemType.PRODUCT, a),
                new CatalogItemRef(CatalogItemType.PRODUCT, b));
        var napa = priced.lines().get(1);
        assertThat(napa).isEqualTo(new CheckoutPricing.LineSnapshot(CatalogItemRef.product(a), "Napa", "Paracetamol",
                "Strip", false, 2, new BigDecimal("30.00"), new BigDecimal("32.00"), new BigDecimal("27.00"),
                new BigDecimal("3.00"), productDiscount, "PRODUCT", "PERCENTAGE", new BigDecimal("10"),
                new BigDecimal("54.00")));
        var seclo = priced.lines().get(2);
        assertThat(seclo.requireValidation()).isTrue();
        assertThat(seclo.genericName()).isNull();
        assertThat(seclo.mrp()).isNull();
        assertThat(seclo.saleUnit()).isEqualTo("Box");
        assertThat(seclo.discountId()).isEqualTo(categoryDiscount);
        assertThat(seclo.discountTargetType()).isEqualTo("CATEGORY");
        assertThat(seclo.discountKind()).isEqualTo("FLAT");
        var bandage = priced.lines().getFirst();
        assertThat(bandage.discountId()).isNull();
        assertThat(bandage.discountTargetType()).isNull();
        assertThat(bandage.discountKind()).isNull();
        assertThat(bandage.discountValue()).isNull();
        assertThat(bandage.unitSaving()).isEqualByComparingTo("0.00");
        assertThat(priced.pricedOn()).isEqualTo(TODAY);
    }

    // U-B7
    @Test
    void totalsFollowTheCartSummaryRulesAndCanExceedTheProductPriceBound() {
        var priced = CheckoutPricing.price(List.of(new Line(a, 2), new Line(b, 3)),
                List.of(product(a, "A", null, "Strip", false), product(b, "B", null, "Box", false)),
                Map.of(a, discounted(a, "30.00", "27.00"), b, plain(b, "135.00")), FEE, new BigDecimal("476.25"));
        assertThat(priced.lines()).extracting(CheckoutPricing.LineSnapshot::lineTotal)
                .containsExactly(new BigDecimal("54.00"), new BigDecimal("405.00"));
        assertThat(priced.items()).isEqualTo(new BigDecimal("459.00"));
        assertThat(priced.saving()).isEqualTo(new BigDecimal("6.00"));
        assertThat(priced.deliveryFee()).isEqualTo(new BigDecimal("17.25"));
        assertThat(priced.total()).isEqualTo(new BigDecimal("476.25"));

        var free = CheckoutPricing.price(List.of(new Line(a, 1)), List.of(product(a, "A", null, "Strip", false)),
                Map.of(a, plain(a, "30.00")), BigDecimal.ZERO, new BigDecimal("30.00"));
        assertThat(free.deliveryFee()).isEqualTo(new BigDecimal("0.00"));
        assertThat(free.total()).isEqualTo(new BigDecimal("30.00"));

        var large = CheckoutPricing.price(List.of(new Line(a, 99), new Line(b, 99)),
                List.of(product(a, "A", null, "Strip", false), product(b, "B", null, "Box", false)),
                Map.of(a, plain(a, "9999999.99"), b, plain(b, "9999999.99")), new BigDecimal("9999999.99"),
                new BigDecimal("1989999998.01"));
        assertThat(large.items()).isEqualTo(new BigDecimal("1979999998.02"));
        assertThat(large.total()).isEqualTo(new BigDecimal("1989999998.01"));
    }

    // U-B8
    @Test
    void anUnlistedOrUnpricedProductOrADifferentTotalIsACheckoutChange() {
        var listed = List.of(product(a, "A", null, "Strip", false));
        var prices = Map.of(a, plain(a, "30.00"));
        assertChanged(() -> CheckoutPricing.price(List.of(new Line(b, 1)), listed, prices, FEE, new BigDecimal("47.25")));
        assertChanged(() -> CheckoutPricing.price(List.of(new Line(a, 1)), List.of(product(a, "A", null, "S", false)),
                Map.of(), FEE, new BigDecimal("47.25")));
        var inactive = product(a, "A", null, "Strip", false);
        when(inactive.active()).thenReturn(false);
        assertChanged(() -> CheckoutPricing.price(List.of(new Line(a, 1)), List.of(inactive), prices, FEE,
                new BigDecimal("47.25")));
        assertChanged(() -> CheckoutPricing.price(List.of(new Line(a, 1)), listed, prices, FEE, new BigDecimal("47.24")));
        assertChanged(() -> CheckoutPricing.price(List.of(new Line(a, 1)), listed, prices, FEE, new BigDecimal("47.26")));
        assertThat(CheckoutPricing.price(List.of(new Line(a, 1)), listed, prices, FEE, new BigDecimal("47.25")).total())
                .isEqualByComparingTo("47.25");
    }

    private static void assertChanged(org.assertj.core.api.ThrowableAssert.ThrowingCallable call) {
        assertThatThrownBy(call).isInstanceOf(CheckoutChangedException.class);
    }

    private static Product product(UUID id, String name, String genericName, String saleUnit, boolean validation) {
        var product = mock(Product.class);
        when(product.id()).thenReturn(id);
        when(product.active()).thenReturn(true);
        when(product.requireValidation()).thenReturn(validation);
        when(product.fields()).thenReturn(new ProductRules.CatalogFields(name, null, genericName, null, null, saleUnit,
                null, UUID.randomUUID(), validation, true));
        return product;
    }

    private static EffectivePrice plain(UUID id, String price) {
        return new EffectivePrice(id, Money.parse(price), null, Money.parse(price), new BigDecimal("0.00"), null, null,
                null, null, TODAY);
    }

    private static EffectivePrice discounted(UUID id, String selling, String price) {
        return new EffectivePrice(id, Money.parse(selling), null, Money.parse(price),
                new BigDecimal(selling).subtract(new BigDecimal(price)), UUID.randomUUID(), DiscountTargetType.PRODUCT,
                DiscountKind.FLAT, new BigDecimal(selling).subtract(new BigDecimal(price)), TODAY);
    }
}
