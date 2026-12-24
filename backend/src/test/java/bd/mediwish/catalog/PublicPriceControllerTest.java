package bd.mediwish.catalog;

import bd.mediwish.web.WebTestFixtures;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.Optional;
import java.util.UUID;
import java.util.stream.Stream;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
import tools.jackson.databind.json.JsonMapper;

class PublicPriceControllerTest {
    private static final UUID ID = UUID.fromString("0d6f3b0e-7f4a-4b7e-9a51-2a2f3c4d5e6f");
    private final CurrentPrices prices = mock(CurrentPrices.class);
    private final org.springframework.test.web.servlet.MockMvc mvc = WebTestFixtures.catalogMvc(new PublicPriceController(prices));

    @ParameterizedTest(name = "{0}")
    @MethodSource("prices")
    void exposesOnlyTheAcceptedAnonymousPriceProjection(String label, EffectivePrice price, String expected)
            throws Exception {
        when(prices.forActiveProduct(ID)).thenReturn(Optional.of(price));
        var response = mvc.perform(get("/api/products/" + ID + "/price").header("Authorization", "Bearer irrelevant"))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(header().exists("X-Request-ID")).andReturn().getResponse();
        var json = JsonMapper.builder().build();
        assertThat(json.readTree(response.getContentAsString())).as(label).isEqualTo(json.readTree(expected));
    }

    static Stream<Arguments> prices() {
        var day = LocalDate.of(2030, 1, 15);
        return Stream.of(
                Arguments.of("category percentage with MRP", new EffectivePrice(ID, Money.parse("150"),
                        Money.parse("160"), Money.parse("135"), new BigDecimal("15.00"), UUID.randomUUID(),
                        DiscountTargetType.CATEGORY, DiscountKind.PERCENTAGE, new BigDecimal("10.00"), day), """
                        {"productId":"%s","sellingPrice":"150.00","mrp":"160.00","price":"135.00","saving":"15.00",
                        "discount":{"targetType":"CATEGORY","kind":"PERCENTAGE","value":"10"}}
                        """.formatted(ID)),
                Arguments.of("Product flat amount without MRP", new EffectivePrice(ID, Money.parse("100"), null,
                        Money.parse("85"), new BigDecimal("15.00"), UUID.randomUUID(), DiscountTargetType.PRODUCT,
                        DiscountKind.FLAT, new BigDecimal("15.00"), day), """
                        {"productId":"%s","sellingPrice":"100.00","mrp":null,"price":"85.00","saving":"15.00",
                        "discount":{"targetType":"PRODUCT","kind":"FLAT","value":"15.00"}}
                        """.formatted(ID)),
                Arguments.of("undiscounted", new EffectivePrice(ID, Money.parse("20"), null, Money.parse("20"),
                        new BigDecimal("0.00"), null, null, null, null, day), """
                        {"productId":"%s","sellingPrice":"20.00","mrp":null,"price":"20.00","saving":"0.00",
                        "discount":null}
                        """.formatted(ID)));
    }

    @Test
    void malformedUnknownInactiveAndUnpricedProductsShareNotFound() throws Exception {
        when(prices.forActiveProduct(ID)).thenReturn(Optional.empty());
        for (String id : new String[]{ID.toString(), "malformed"}) {
            mvc.perform(get("/api/products/" + id + "/price")).andExpect(status().isNotFound())
                    .andExpect(jsonPath("$.code").value("NOT_FOUND"));
        }
        verify(prices, times(1)).forActiveProduct(ID);
    }
}
