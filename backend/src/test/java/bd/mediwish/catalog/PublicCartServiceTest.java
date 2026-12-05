package bd.mediwish.catalog;

import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/** Quote orchestration with Mockito repositories (Ticket 23 U-B16 to U-B22); the SQL is proven by the cart ITs. */
class PublicCartServiceTest {
    private static final Instant NOW = Instant.parse("2026-12-01T00:00:00Z");
    private static final LocalDate TODAY = LocalDate.of(2026, 12, 4);

    private final ProductRepository products = mock(ProductRepository.class);
    private final ProductImageRepository images = mock(ProductImageRepository.class);
    private final CurrentPrices prices = mock(CurrentPrices.class);
    private final DiscountCalendar calendar = mock(DiscountCalendar.class);
    private final PublicCartService service = new PublicCartService(products, images, prices, calendar);
    private final Category category = new Category(UUID.randomUUID(), "Cart", null, NOW);

    // U-B16
    @Test
    void inactiveUnpricedAndUnknownProductsAreIdenticalUnavailableLines() {
        when(calendar.today()).thenReturn(TODAY);
        var inactive = product(false, "40.00");
        var unpriced = product(true, null);
        UUID unknown = UUID.randomUUID();
        var request = List.of(line(inactive.id(), 2), line(unpriced.id(), 2), line(unknown, 2));
        when(products.findWithCategoryByIdIn(ids(request))).thenReturn(List.of(inactive, unpriced));
        when(prices.forProducts(List.of(), TODAY)).thenReturn(Map.of());

        var quote = service.quote(request);

        assertThat(quote.lines()).containsExactly(unavailable(inactive.id(), 2), unavailable(unpriced.id(), 2),
                unavailable(unknown, 2));
        assertThat(quote.summary()).isEqualTo(new PublicCartSummary("0.00", "0.00", 0, 3));
        verify(prices, never()).forProducts(List.of(inactive, unpriced), TODAY);
        verifyNoInteractions(images);
    }

    // U-B17
    @Test
    void linesComeBackInRequestOrderWhateverOrderTheRepositoryUses() {
        when(calendar.today()).thenReturn(TODAY);
        var first = product(true, "10.00");
        var second = product(true, "20.00");
        var third = product(true, "30.00");
        var request = List.of(line(third.id(), 3), line(first.id(), 1), line(second.id(), 2));
        when(products.findWithCategoryByIdIn(ids(request))).thenReturn(List.of(first, second, third));
        var listed = List.of(first, second, third);
        var listedPrices = plain(listed);
        when(prices.forProducts(listed, TODAY)).thenReturn(listedPrices);

        var quote = service.quote(request);

        assertThat(quote.lines()).extracting(PublicCartLine::productId)
                .containsExactly(third.id(), first.id(), second.id());
        assertThat(quote.lines()).extracting(PublicCartLine::quantity).containsExactly(3, 1, 2);
        assertThat(quote.lines()).extracting(PublicCartLine::lineTotal).containsExactly("90.00", "10.00", "40.00");
        assertThat(quote.summary()).isEqualTo(new PublicCartSummary("140.00", "0.00", 3, 0));
    }

    // U-B18
    @Test
    void theDiscountedPriceFromCurrentPricesIsUsedNotTheSellingPrice() {
        when(calendar.today()).thenReturn(TODAY);
        var product = product(true, "120.00");
        var request = List.of(line(product.id(), 2));
        when(products.findWithCategoryByIdIn(ids(request))).thenReturn(List.of(product));
        var discounted = new EffectivePrice(product.id(), Money.parse("120.00"), Money.parse("150.00"),
                Money.parse("108.00"), new BigDecimal("12.00"), UUID.randomUUID(), DiscountTargetType.PRODUCT,
                DiscountKind.PERCENTAGE, new BigDecimal("10.00"), TODAY);
        var byId = Map.of(product.id(), discounted);
        when(prices.forProducts(List.of(product), TODAY)).thenReturn(byId);

        var line = service.quote(request).lines().getFirst();

        assertThat(line.status()).isEqualTo(PublicCartLine.Status.AVAILABLE);
        assertThat(line.price()).isEqualTo(new PublicPriceView("120.00", "150.00", "108.00", "12.00",
                new PublicDiscount(DiscountTargetType.PRODUCT, DiscountKind.PERCENTAGE, "10")));
        assertThat(line.lineTotal()).isEqualTo("216.00");
        assertThat(line.lineSaving()).isEqualTo("24.00");
        assertThat(line.product()).isEqualTo(new PublicCartProduct(product.fields().name(), "Paracetamol",
                "Strip of 10", null));
    }

    // U-B19
    @Test
    void anEmptyListReadsTodayOnceAndNoRepository() {
        when(calendar.today()).thenReturn(TODAY, TODAY.plusDays(1));

        var quote = service.quote(List.of());

        assertThat(quote).isEqualTo(new PublicCartQuote(List.of(), new PublicCartSummary("0.00", "0.00", 0, 0), TODAY));
        verify(calendar, times(1)).today();
        verifyNoInteractions(products, images, prices);
    }

    // U-B20
    @Test
    void mainImagesAreReadOnceForListedIdsOnlyAndNotAtAllWithoutAListedProduct() {
        when(calendar.today()).thenReturn(TODAY);
        var shown = product(true, "10.00");
        var other = product(true, "20.00");
        var hidden = product(false, "30.00");
        UUID unknown = UUID.randomUUID();
        var request = List.of(line(hidden.id(), 1), line(shown.id(), 1), line(unknown, 1), line(other.id(), 1));
        when(products.findWithCategoryByIdIn(ids(request))).thenReturn(List.of(shown, hidden, other));
        var listed = List.of(shown, other);
        var listedPrices = plain(listed);
        when(prices.forProducts(listed, TODAY)).thenReturn(listedPrices);
        UUID shownId = shown.id();
        var main = mock(ProductImage.class);
        UUID imageId = UUID.randomUUID();
        when(main.id()).thenReturn(imageId);
        when(main.productId()).thenReturn(shownId);
        when(main.contentType()).thenReturn("image/png");
        when(main.altText()).thenReturn("Front");
        when(main.width()).thenReturn(3);
        when(main.height()).thenReturn(2);
        when(images.findMainImages(List.of(shown.id(), other.id()))).thenReturn(List.of(main));

        var quote = service.quote(request);

        verify(images, times(1)).findMainImages(anyCollection());
        verify(images).findMainImages(List.of(shown.id(), other.id()));
        assertThat(quote.lines().get(1).product().image()).isEqualTo(new PublicCatalogImage(
                ProductImageRules.publicPath(imageId, "image/png"), "Front", 3, 2));
        assertThat(quote.lines().get(3).product().image()).isNull();

        // No listed Product: the Product read only.
        var onlyHidden = List.of(line(hidden.id(), 1), line(unknown, 1));
        when(products.findWithCategoryByIdIn(ids(onlyHidden))).thenReturn(List.of(hidden));
        when(prices.forProducts(List.of(), TODAY)).thenReturn(Map.of());
        service.quote(onlyHidden);
        verify(images, times(1)).findMainImages(anyCollection());
    }

    // U-B21
    @Test
    void todayIsReadOncePassedToCurrentPricesAndReturnedAsPricedOn() {
        when(calendar.today()).thenReturn(TODAY, TODAY.plusDays(1));
        var product = product(true, "10.00");
        var request = List.of(line(product.id(), 1));
        when(products.findWithCategoryByIdIn(ids(request))).thenReturn(List.of(product));
        var listedPrices = plain(List.of(product));
        when(prices.forProducts(List.of(product), TODAY)).thenReturn(listedPrices);

        var quote = service.quote(request);

        assertThat(quote.pricedOn()).isEqualTo(TODAY);
        verify(calendar, times(1)).today();
        verify(prices).forProducts(List.of(product), TODAY);
        verify(prices, times(1)).forProducts(anyCollection(), any());
        verify(prices, never()).forProducts(anyCollection());
        verify(products, times(1)).findWithCategoryByIdIn(anyCollection());
    }

    // U-B22
    @Test
    void aListedProductWithoutACardIsUnavailableAndLineMoneyComesFromTheEffectivePrice() {
        when(calendar.today()).thenReturn(TODAY);
        var priced = product(true, "33.33");
        var vanishedPrice = product(true, "50.00");
        var request = List.of(line(priced.id(), 3), line(vanishedPrice.id(), 1));
        when(products.findWithCategoryByIdIn(ids(request))).thenReturn(List.of(priced, vanishedPrice));
        var rounded = new EffectivePrice(priced.id(), Money.parse("33.33"), null, Money.parse("30.00"),
                new BigDecimal("3.33"), UUID.randomUUID(), DiscountTargetType.CATEGORY, DiscountKind.PERCENTAGE,
                new BigDecimal("10.00"), TODAY);
        var byId = new HashMap<UUID, EffectivePrice>();
        byId.put(priced.id(), rounded);
        when(prices.forProducts(List.of(priced, vanishedPrice), TODAY)).thenReturn(byId);

        var quote = service.quote(request);

        assertThat(quote.lines().get(0)).extracting(PublicCartLine::lineTotal, PublicCartLine::lineSaving)
                .containsExactly("90.00", "9.99");
        assertThat(quote.lines().get(1)).isEqualTo(unavailable(vanishedPrice.id(), 1));
        assertThat(quote.summary()).isEqualTo(new PublicCartSummary("90.00", "9.99", 1, 1));
    }

    private Product product(boolean active, String sellingPrice) {
        var product = mock(Product.class);
        UUID id = UUID.randomUUID();
        var fields = new ProductRules.CatalogFields("Napa " + id, "Brand", "Paracetamol", "Maker", "Tablet",
                "Strip of 10", "Synthetic description", category.id(), false, active);
        when(product.id()).thenReturn(id);
        when(product.kind()).thenReturn(ProductKind.MEDICINE);
        when(product.category()).thenReturn(category);
        when(product.fields()).thenReturn(fields);
        when(product.active()).thenReturn(active);
        when(product.sellingPrice()).thenReturn(sellingPrice == null ? null : Money.parse(sellingPrice));
        return product;
    }

    private static Map<UUID, EffectivePrice> plain(List<Product> listed) {
        var result = new HashMap<UUID, EffectivePrice>();
        for (Product product : listed) {
            Money price = product.sellingPrice();
            result.put(product.id(), new EffectivePrice(product.id(), price, null, price, new BigDecimal("0.00"),
                    null, null, null, null, TODAY));
        }
        return result;
    }

    private static PublicCartRequests.Line line(UUID id, int quantity) {
        return new PublicCartRequests.Line(id, quantity);
    }

    private static List<UUID> ids(List<PublicCartRequests.Line> lines) {
        return lines.stream().map(PublicCartRequests.Line::productId).toList();
    }

    private static PublicCartLine unavailable(UUID id, int quantity) {
        return new PublicCartLine(id, quantity, PublicCartLine.Status.UNAVAILABLE, null, null, null, null);
    }
}
