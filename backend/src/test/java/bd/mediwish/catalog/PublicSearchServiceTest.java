package bd.mediwish.catalog;

import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyDouble;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/** Search read-model orchestration with Mockito repositories; the SQL itself is proven by the PublicSearch ITs. */
class PublicSearchServiceTest {
    private static final Instant NOW = Instant.parse("2026-12-01T00:00:00Z");
    private static final LocalDate TODAY = LocalDate.of(2026, 12, 1);
    private static final int SIZE = 24;

    private final ProductRepository products = mock(ProductRepository.class);
    private final ProductImageRepository images = mock(ProductImageRepository.class);
    private final CurrentPrices prices = mock(CurrentPrices.class);
    private final DiscountCalendar calendar = mock(DiscountCalendar.class);
    private final PublicSearchService service = new PublicSearchService(products, images, prices, calendar);
    private final Category category = new Category(UUID.randomUUID(), "Search", null, NOW);

    @Test
    void passesTheNormalizedQueryPatternsFlagsBoundsDateSortAndPagingToTheRepository() {
        when(calendar.today()).thenReturn(TODAY);
        UUID categoryId = UUID.randomUUID();
        var request = new PublicSearchRequests.Search("na_pa", categoryId, PublicSearchRequests.PriceBucket.FROM_100_TO_500,
                PublicSearchRequests.Sort.PRICE_DESC, 2);
        when(products.countSearchListed("na_pa", "na\\_pa%", "%na\\_pa%", true, true, 0.45, categoryId.toString(),
                "100.00", "500.00", TODAY)).thenReturn(100L);
        when(products.searchListedIds("na_pa", "na\\_pa%", "%na\\_pa%", true, true, 0.45, categoryId.toString(),
                "100.00", "500.00", TODAY, "PRICE_DESC", SIZE, 2 * SIZE)).thenReturn(List.of(UUID.randomUUID()));

        // The ranked id is not loaded as a Product here, so the page has no card.
        var page = service.search(request);

        verify(products).countSearchListed("na_pa", "na\\_pa%", "%na\\_pa%", true, true, 0.45,
                categoryId.toString(), "100.00", "500.00", TODAY);
        verify(products).searchListedIds("na_pa", "na\\_pa%", "%na\\_pa%", true, true, 0.45, categoryId.toString(),
                "100.00", "500.00", TODAY, "PRICE_DESC", SIZE, 2 * SIZE);
        assertThat(page).isEqualTo(new PublicSearchPage(List.of(), 2, SIZE, 100));
    }

    @Test
    void shortQueriesWithoutCategoryPassNullsAndDisabledFlags() {
        when(calendar.today()).thenReturn(TODAY);
        var request = new PublicSearchRequests.Search("ab", null, PublicSearchRequests.PriceBucket.ANY,
                PublicSearchRequests.Sort.BEST_MATCH, 0);
        when(products.countSearchListed("ab", "ab%", "%ab%", false, false, 0.45, null, null, null, TODAY))
                .thenReturn(0L);

        service.search(request);

        verify(products).countSearchListed("ab", "ab%", "%ab%", false, false, 0.45, null, null, null, TODAY);
    }

    @Test
    void restoresTheIdOrderOfTheRankedQuery() {
        var listed = products(3);
        var ids = listed.stream().map(Product::id).toList();
        stubSearch(3, ids);
        when(products.findWithCategoryByIdIn(ids)).thenReturn(List.of(listed.get(2), listed.get(0), listed.get(1)));
        when(images.findMainImages(ids)).thenReturn(List.of());
        var listedPrices = pricesFor(listed);
        when(prices.forProducts(listed, TODAY)).thenReturn(listedPrices);

        var page = service.search(search(0));

        assertThat(page.items()).extracting(PublicProductCard::id).containsExactlyElementsOf(ids);
        assertThat(page.totalItems()).isEqualTo(3);
        assertThat(page.size()).isEqualTo(SIZE);
    }

    @Test
    void noMatchReturnsAnEmptyPageWithoutFurtherQueries() {
        when(calendar.today()).thenReturn(TODAY);
        when(products.countSearchListed(anyString(), anyString(), anyString(), anyBoolean(), anyBoolean(), anyDouble(),
                any(), any(), any(), any())).thenReturn(0L);

        var page = service.search(search(0));

        assertThat(page).isEqualTo(new PublicSearchPage(List.of(), 0, SIZE, 0));
        verify(products, never()).searchListedIds(anyString(), anyString(), anyString(), anyBoolean(), anyBoolean(),
                anyDouble(), any(), any(), any(), any(), anyString(), anyInt(), anyInt());
        verify(products, never()).findWithCategoryByIdIn(any());
        verifyNoInteractions(images, prices);
    }

    @Test
    void pagePastTheLastMatchKeepsTheTrueTotalWithoutAnIdsQuery() {
        when(calendar.today()).thenReturn(TODAY);
        when(products.countSearchListed(anyString(), anyString(), anyString(), anyBoolean(), anyBoolean(), anyDouble(),
                any(), any(), any(), any())).thenReturn(30L);

        var page = service.search(search(2));

        assertThat(page).isEqualTo(new PublicSearchPage(List.of(), 2, SIZE, 30));
        verify(products, never()).searchListedIds(anyString(), anyString(), anyString(), anyBoolean(), anyBoolean(),
                anyDouble(), any(), any(), any(), any(), anyString(), anyInt(), anyInt());
        verifyNoInteractions(images, prices);
    }

    @Test
    void missingProductsAndProductsWithoutAPriceAreSkipped() {
        var listed = products(3);
        var ids = new ArrayList<>(listed.stream().map(Product::id).toList());
        UUID vanished = UUID.randomUUID();
        ids.add(1, vanished);
        stubSearch(4, ids);
        when(products.findWithCategoryByIdIn(ids)).thenReturn(listed);
        when(images.findMainImages(ids)).thenReturn(List.of());
        var byId = new HashMap<>(pricesFor(listed));
        byId.remove(listed.get(2).id());
        when(prices.forProducts(listed, TODAY)).thenReturn(byId);

        var page = service.search(search(0));

        assertThat(page.items()).extracting(PublicProductCard::id)
                .containsExactly(listed.get(0).id(), listed.get(1).id());
        assertThat(page.totalItems()).isEqualTo(4);
    }

    @Test
    void imagesAndPricesAreEachRequestedOnceForTheWholePage() {
        var listed = products(SIZE);
        var ids = listed.stream().map(Product::id).toList();
        stubSearch(SIZE, ids);
        when(products.findWithCategoryByIdIn(ids)).thenReturn(listed);
        var main = mock(ProductImage.class);
        UUID imageId = UUID.randomUUID();
        when(main.id()).thenReturn(imageId);
        when(main.productId()).thenReturn(ids.get(3));
        when(main.contentType()).thenReturn("image/png");
        when(main.altText()).thenReturn("Front");
        when(main.width()).thenReturn(3);
        when(main.height()).thenReturn(2);
        when(images.findMainImages(ids)).thenReturn(List.of(main));
        var listedPrices = pricesFor(listed);
        when(prices.forProducts(listed, TODAY)).thenReturn(listedPrices);

        var page = service.search(search(0));

        assertThat(page.items()).hasSize(SIZE);
        assertThat(page.items().get(3).image()).isEqualTo(new PublicCatalogImage(
                ProductImageRules.publicPath(imageId, "image/png"), "Front", 3, 2));
        assertThat(page.items().get(0).image()).isNull();
        verify(products, times(1)).findWithCategoryByIdIn(ids);
        verify(images, times(1)).findMainImages(ids);
        verify(prices, times(1)).forProducts(listed, TODAY);
        verify(images, times(1)).findMainImages(anyCollection());
        verify(prices, times(1)).forProducts(anyCollection(), any());
    }

    @Test
    void cardPricesUseTheSameDayAsTheRankingQueryWhenTheClockMovesOn() {
        var listed = products(2);
        var ids = listed.stream().map(Product::id).toList();
        stubSearch(2, ids);
        when(calendar.today()).thenReturn(TODAY, TODAY.plusDays(1));
        when(products.findWithCategoryByIdIn(ids)).thenReturn(listed);
        when(images.findMainImages(ids)).thenReturn(List.of());
        var listedPrices = pricesFor(listed);
        when(prices.forProducts(listed, TODAY)).thenReturn(listedPrices);

        var page = service.search(search(0));

        assertThat(page.items()).extracting(PublicProductCard::id).containsExactlyElementsOf(ids);
        verify(calendar, times(1)).today();
        verify(prices).forProducts(listed, TODAY);
        verify(prices, never()).forProducts(anyCollection());
        verify(prices, never()).forProducts(anyCollection(), eq(TODAY.plusDays(1)));
    }

    @Test
    void pageExactlyAtTheTotalSkipsTheIdsQuery() {
        when(calendar.today()).thenReturn(TODAY);
        when(products.countSearchListed(anyString(), anyString(), anyString(), anyBoolean(), anyBoolean(), anyDouble(),
                any(), any(), any(), any())).thenReturn((long) SIZE);

        var page = service.search(search(1));

        assertThat(page).isEqualTo(new PublicSearchPage(List.of(), 1, SIZE, SIZE));
        verify(products, never()).searchListedIds(anyString(), anyString(), anyString(), anyBoolean(), anyBoolean(),
                anyDouble(), any(), any(), any(), any(), anyString(), anyInt(), anyInt());
        verifyNoInteractions(images, prices);
    }

    private static PublicSearchRequests.Search search(int page) {
        return new PublicSearchRequests.Search("napa", null, PublicSearchRequests.PriceBucket.ANY,
                PublicSearchRequests.Sort.BEST_MATCH, page);
    }

    private void stubSearch(long total, List<UUID> ids) {
        when(calendar.today()).thenReturn(TODAY);
        when(products.countSearchListed("napa", "napa%", "%napa%", true, true, 0.45, null, null, null, TODAY))
                .thenReturn(total);
        when(products.searchListedIds("napa", "napa%", "%napa%", true, true, 0.45, null, null, null, TODAY,
                "BEST_MATCH", SIZE, 0)).thenReturn(ids);
    }

    private List<Product> products(int count) {
        var result = new ArrayList<Product>();
        for (int index = 0; index < count; index++) {
            var product = mock(Product.class);
            UUID id = UUID.randomUUID();
            var fields = new ProductRules.CatalogFields("Napa " + index, "Brand", "Paracetamol", "Maker", "Tablet",
                    "Strip of 10", "Synthetic description", category.id(), false, true);
            when(product.id()).thenReturn(id);
            when(product.kind()).thenReturn(ProductKind.MEDICINE);
            when(product.category()).thenReturn(category);
            when(product.fields()).thenReturn(fields);
            when(product.sellingPrice()).thenReturn(Money.parse("20.00"));
            result.add(product);
        }
        return result;
    }

    private static Map<UUID, EffectivePrice> pricesFor(List<Product> products) {
        var result = new HashMap<UUID, EffectivePrice>();
        for (Product product : products) {
            result.put(product.id(), new EffectivePrice(product.id(), Money.parse("20.00"), null, Money.parse("20.00"),
                    new BigDecimal("0.00"), null, null, null, null, TODAY));
        }
        return result;
    }
}
