package bd.mediwish.catalog;

import bd.mediwish.web.WebTestFixtures;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import tools.jackson.databind.json.JsonMapper;

import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Ticket 49 U-B5 (E2E-49-03; implementation plan C2): the staff controller and serialization over a mocked service. The
 * exact key order {@code calculatedAt, windowStart, windowEnd, items[{productId, name, saleUnit, units}]}, {@code null}
 * serialized as {@code null} and never omitted (a never-calculated store is three {@code null}s and {@code items: []}),
 * the response headers, and {@code 400 INVALID_REQUEST} for every query string (a key, a repeated key, an empty value, the
 * bare {@code ?}) with the service never called; no query string reads once. The query check lives in the controller, so
 * it is pinned here.
 *
 * <p>Assumptions, each living only in {@link #view} and the field declarations: {@code StaffMostSoldController(
 * StaffMostSoldService)} with a handler taking the {@code HttpServletRequest}, {@code StaffMostSoldService.read()}
 * returning {@code MostSoldViews.Staff(Instant calculatedAt, LocalDate windowStart, LocalDate windowEnd,
 * List<Item> items)} (the window fields are the inclusive Dhaka dates {@code D-30} and {@code D-1}, C2) with {@code Item(UUID productId, String name, String saleUnit, long units)}. Written test-first.
 */
@DisplayName("UT-49-03 Staff Most Sold controller")
class StaffMostSoldControllerTest {
    private static final String ROUTE = "/api/staff/most-sold";

    private final StaffMostSoldService service = mock(StaffMostSoldService.class);
    private final MockMvc mvc = WebTestFixtures.catalogMvc(new StaffMostSoldController(service));

    private static MostSoldViews.Staff view(Instant calculatedAt, LocalDate start, LocalDate end,
                                            List<MostSoldViews.Item> items) {
        return new MostSoldViews.Staff(calculatedAt, start, end, items);
    }

    @Test
    void serializesTheExactKeysInOrderWithTheItemsInRankOrder() throws Exception {
        var first = UUID.fromString("00000000-0000-4000-8000-000000000001");
        var second = UUID.fromString("00000000-0000-4000-8000-000000000002");
        when(service.read()).thenReturn(view(Instant.parse("2026-12-18T21:00:03.512Z"),
                LocalDate.of(2026, 11, 19), LocalDate.of(2026, 12, 18),
                List.of(new MostSoldViews.Item(first, "Synthetic Tablet", "Strip", 120),
                        new MostSoldViews.Item(second, "Synthetic Syrup", "Bottle", 45))));

        var response = mvc.perform(get(ROUTE)).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store")).andExpect(header().exists("X-Request-ID"))
                .andExpect(header().doesNotExist("Set-Cookie"))
                .andExpect(jsonPath("$.calculatedAt").value("2026-12-18T21:00:03.512Z"))
                .andExpect(jsonPath("$.windowStart").value("2026-11-19"))
                .andExpect(jsonPath("$.windowEnd").value("2026-12-18"))
                .andExpect(jsonPath("$.items[0].productId").value(first.toString()))
                .andExpect(jsonPath("$.items[0].units").value(120))
                .andExpect(jsonPath("$.items[1].name").value("Synthetic Syrup"))
                .andReturn().getResponse();

        var tree = JsonMapper.builder().build().readTree(response.getContentAsString());
        assertThat(new ArrayList<>(tree.propertyNames())).containsExactly("calculatedAt", "windowStart", "windowEnd",
                "items");
        assertThat(new ArrayList<>(tree.get("items").get(0).propertyNames())).containsExactly("productId", "name",
                "saleUnit", "units");
        assertThat(tree.get("items")).hasSize(2);
    }

    @Test
    void aNeverCalculatedStoreSerializesThreeNullsAndAnEmptyList() throws Exception {
        when(service.read()).thenReturn(view(null, null, null, List.of()));

        var response = mvc.perform(get(ROUTE)).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store")).andReturn().getResponse();

        var tree = JsonMapper.builder().build().readTree(response.getContentAsString());
        assertThat(new ArrayList<>(tree.propertyNames())).containsExactly("calculatedAt", "windowStart", "windowEnd",
                "items");
        for (String key : new String[]{"calculatedAt", "windowStart", "windowEnd"}) {
            assertThat(tree.has(key)).as(key + " is present").isTrue();
            assertThat(tree.get(key).isNull()).as(key + " is null").isTrue();
        }
        assertThat(tree.get("items").isArray()).isTrue();
        assertThat(tree.get("items")).isEmpty();
    }

    @Test
    void noQueryStringReadsOnce() throws Exception {
        when(service.read()).thenReturn(view(null, null, null, List.of()));

        mvc.perform(get(ROUTE)).andExpect(status().isOk());

        verify(service).read();
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "?limit=100", "?days=7", "?from=2026-12-01&to=2026-12-10", "?page=0", "?category=1", "?q=a",
            "?x", "?x=", "?a=1&a=2", "?a=1&b=2"
    })
    void refusesAnyQueryBeforeTheServiceIsRead(String query) throws Exception {
        mvc.perform(get(ROUTE + query)).andExpect(status().isBadRequest())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.code").value("INVALID_REQUEST"));

        verify(service, never()).read();
    }

    @Test
    void refusesAnEmptyQueryStringTheBareQuestionMark() throws Exception {
        // A request line ending in a bare "?" reaches the servlet with an empty, not an absent, query string.
        MockHttpServletRequestBuilder bare = get(ROUTE).with(request -> {
            request.setQueryString("");
            return request;
        });

        mvc.perform(bare).andExpect(status().isBadRequest())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.code").value("INVALID_REQUEST"));

        verify(service, never()).read();
    }

    @Test
    void refusesALongValueWithoutEchoingIt() throws Exception {
        var response = mvc.perform(get(ROUTE + "?q=" + "x".repeat(10_240))).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_REQUEST")).andReturn().getResponse();

        assertThat(response.getContentAsString()).doesNotContain("xxxx");
        verify(service, never()).read();
    }
}
