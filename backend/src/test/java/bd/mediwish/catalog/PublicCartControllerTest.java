package bd.mediwish.catalog;

import bd.mediwish.web.WebTestFixtures;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Guest cart quote HTTP contract with a controlled service (Ticket 23 T4); the SQL is covered by the cart ITs. */
class PublicCartControllerTest {
    private static final UUID A = UUID.fromString("5b0c1f0e-3d0b-4c58-9d3a-0d7a2f6f5a11");
    private static final UUID B = UUID.fromString("9e1f2f2e-4a51-4d1e-9a65-3f1e2d7c1a01");
    private final PublicCartService service = mock(PublicCartService.class);
    private final MockMvc mvc = WebTestFixtures.catalogMvc(new PublicCartController(service));

    @Test
    void validBodyIsParsedAndTheQuoteHasTheExactContractShape() throws Exception {
        var request = List.of(new PublicCartRequests.Line(A, 1), new PublicCartRequests.Line(B, 3));
        var image = new PublicCatalogImage("/api/public/product-images/front.png", "Front", 800, 800);
        var available = new PublicCartLine(A, 1, PublicCartLine.Status.AVAILABLE,
                new PublicCartProduct("Cetrizol 10", "Cetirizine", "Strip of 10 tablets", image),
                new PublicPriceView("30.00", "32.00", "27.00", "3.00",
                        new PublicDiscount(DiscountTargetType.PRODUCT, DiscountKind.PERCENTAGE, "10")),
                "27.00", "3.00");
        var unavailable = new PublicCartLine(B, 3, PublicCartLine.Status.UNAVAILABLE, null, null, null, null);
        when(service.quote(request)).thenReturn(new PublicCartQuote(List.of(available, unavailable),
                new PublicCartSummary("27.00", "3.00", 1, 1), LocalDate.of(2026, 12, 4)));

        mvc.perform(post("/api/cart/quote").contentType("application/json")
                        .content("{\"lines\":[{\"productId\":\"" + A.toString().toUpperCase() + "\",\"quantity\":1},"
                                + "{\"productId\":\"" + B + "\",\"quantity\":3}]}"))
                .andExpect(status().isOk())
                .andExpect(header().exists("X-Request-ID"))
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(header().doesNotExist("Set-Cookie"))
                .andExpect(content().json("{\"lines\":["
                        + "{\"productId\":\"" + A + "\",\"quantity\":1,\"status\":\"AVAILABLE\","
                        + "\"product\":{\"name\":\"Cetrizol 10\",\"genericName\":\"Cetirizine\","
                        + "\"saleUnit\":\"Strip of 10 tablets\",\"image\":{\"url\":\"/api/public/product-images/front.png\","
                        + "\"altText\":\"Front\",\"width\":800,\"height\":800}},"
                        + "\"price\":{\"sellingPrice\":\"30.00\",\"mrp\":\"32.00\",\"price\":\"27.00\",\"saving\":\"3.00\","
                        + "\"discount\":{\"targetType\":\"PRODUCT\",\"kind\":\"PERCENTAGE\",\"value\":\"10\"}},"
                        + "\"lineTotal\":\"27.00\",\"lineSaving\":\"3.00\"},"
                        + "{\"productId\":\"" + B + "\",\"quantity\":3,\"status\":\"UNAVAILABLE\","
                        + "\"product\":null,\"price\":null,\"lineTotal\":null,\"lineSaving\":null}],"
                        + "\"summary\":{\"items\":\"27.00\",\"saving\":\"3.00\",\"availableLines\":1,"
                        + "\"unavailableLines\":1},\"pricedOn\":\"2026-12-04\"}", true));
        verify(service).quote(request);
    }

    @Test
    void aClientPriceAndOtherInvalidBodiesAreRejectedBeforeTheServiceWithoutEcho() throws Exception {
        for (String body : new String[]{
                "{\"lines\":[{\"productId\":\"" + A + "\",\"quantity\":1,\"price\":\"Hiddenword\"}]}",
                "{\"lines\":[{\"productId\":\"" + A + "\",\"quantity\":0}]}",
                "{\"lines\":[{\"productId\":\"Hiddenword\",\"quantity\":1}]}",
                "{\"lines\":[],\"Hiddenword\":1}", "{\"lines\":[{\"productId\":\"Hiddenword\"", ""}) {
            var response = mvc.perform(post("/api/cart/quote").contentType("application/json").content(body))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.code").value("INVALID_REQUEST"))
                    .andExpect(header().exists("X-Request-ID"))
                    .andExpect(header().string("Cache-Control", "no-store"))
                    .andReturn().getResponse().getContentAsString();
            assertThat(response).as("no echo").doesNotContainIgnoringCase("hidden");
        }
        verifyNoInteractions(service);
    }

    @Test
    void nonJsonContentTypeIsABoundedClientError() throws Exception {
        var response = mvc.perform(post("/api/cart/quote").contentType("text/plain")
                        .content("{\"lines\":[{\"productId\":\"Hiddenword\",\"quantity\":1}]}"))
                .andExpect(status().isUnsupportedMediaType())
                .andExpect(jsonPath("$.code").value("INVALID_REQUEST"))
                .andReturn().getResponse().getContentAsString();
        assertThat(response).doesNotContainIgnoringCase("hidden");
        verifyNoInteractions(service);
    }
}
