package bd.mediwish.catalog;

import bd.mediwish.web.WebTestFixtures;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;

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

/** Public search HTTP contract with a controlled read model; the SQL is covered by the PublicSearch ITs. */
class PublicSearchControllerTest {
    private static final UUID ID = UUID.fromString("6f0c1f0e-3d0b-4c58-9d3a-0d7a2f6f5a11");
    private static final UUID CATEGORY = UUID.fromString("0b9c2f2e-4a51-4d1e-9a65-3f1e2d7c1a01");
    private final PublicSearchService service = mock(PublicSearchService.class);
    private final MockMvc mvc = WebTestFixtures.catalogMvc(new PublicSearchController(service));

    @Test
    void validBodyIsParsedAndThePageIsReturnedWithoutTheQuery() throws Exception {
        var card = new PublicProductCard(ID, "Napa 500", "Paracetamol", "Strip of 10", null,
                new PublicPriceView("120.00", null, "95.00", "25.00",
                        new PublicDiscount(DiscountTargetType.PRODUCT, DiscountKind.FLAT, "25.00")));
        var request = new PublicSearchRequests.Search("napa extra", CATEGORY, PublicSearchRequests.PriceBucket.UNDER_100,
                PublicSearchRequests.Sort.PRICE_ASC, 1);
        when(service.search(request)).thenReturn(new PublicSearchPage(List.of(card), 1, 24, 25));

        var body = mvc.perform(post("/api/products/search").contentType("application/json")
                        .content("{\"q\":\"  NAPA   Extra \",\"categoryId\":\"" + CATEGORY.toString().toUpperCase()
                                + "\",\"price\":\"UNDER_100\",\"sort\":\"PRICE_ASC\",\"page\":1}"))
                .andExpect(status().isOk())
                .andExpect(header().exists("X-Request-ID"))
                .andExpect(content().json("{\"items\":[{\"id\":\"" + ID + "\",\"name\":\"Napa 500\","
                        + "\"genericName\":\"Paracetamol\",\"saleUnit\":\"Strip of 10\",\"image\":null,"
                        + "\"price\":{\"sellingPrice\":\"120.00\",\"mrp\":null,\"price\":\"95.00\",\"saving\":\"25.00\","
                        + "\"discount\":{\"targetType\":\"PRODUCT\",\"kind\":\"FLAT\",\"value\":\"25.00\"}}}],"
                        + "\"page\":1,\"size\":24,\"totalItems\":25}", true))
                .andReturn().getResponse().getContentAsString();
        verify(service).search(request);
        assertThat(body).doesNotContainIgnoringCase("napa extra");
    }

    @Test
    void invalidBodiesAreRejectedBeforeTheServiceWithoutEcho() throws Exception {
        for (String body : new String[]{"{\"q\":\"Hiddenword\",\"size\":5}", "{\"q\":\"H\"}",
                "{\"q\":\"Hiddenword\",\"page\":10}", "{\"q\":\"Hiddenword\",\"sort\":\"Hiddenword\"}",
                "{\"q\":\"Hidden\\tword\"}", "[\"Hiddenword\"]", "{\"q\":\"Hiddenword\"", ""}) {
            var response = mvc.perform(post("/api/products/search").contentType("application/json").content(body))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.code").value("INVALID_REQUEST"))
                    .andExpect(header().exists("X-Request-ID"))
                    .andReturn().getResponse().getContentAsString();
            assertThat(response).as("no echo").doesNotContainIgnoringCase("hidden");
        }
        verifyNoInteractions(service);
    }

    @Test
    void nonJsonContentTypeIsABoundedClientError() throws Exception {
        var response = mvc.perform(post("/api/products/search").contentType("text/plain").content("{\"q\":\"Hiddenword\"}"))
                .andExpect(status().isUnsupportedMediaType())
                .andExpect(jsonPath("$.code").value("INVALID_REQUEST"))
                .andReturn().getResponse().getContentAsString();
        assertThat(response).doesNotContainIgnoringCase("hidden");
        verifyNoInteractions(service);
    }
}
