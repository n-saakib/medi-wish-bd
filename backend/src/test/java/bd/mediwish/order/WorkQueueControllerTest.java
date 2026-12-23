package bd.mediwish.order;

import bd.mediwish.web.WebTestFixtures;
import org.junit.jupiter.api.Named;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import tools.jackson.databind.json.JsonMapper;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.stream.Stream;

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
 * Ticket 48 U-B4 (implementation plan C1, C2, C4): the controller and serialization over a mocked service. The exact key
 * order, {@code null} serialized as {@code null} and never omitted, the {@code asOf} forms with 0, 3 and 6 fraction
 * digits, the response headers, and {@code 400 INVALID_REQUEST} for every query string (a key, a repeated key, an empty
 * query string, the bare {@code ?}) with the service never called; no query string reads. The query check lives in the
 * controller, so it is pinned here; IT-48-06 pins the bare {@code ?} end to end on real Tomcat.
 *
 * <p>Assumptions, each living only in a private helper: {@code WorkQueueController(WorkQueueService)} with a handler
 * taking the {@code HttpServletRequest} (so {@code getQueryString()} can tell an absent query from an empty one);
 * {@code WorkQueueService.read()} returning {@code WorkQueueViews.WorkQueues(Instant asOf, List<Integer>
 * agingBoundaryHours, List<Queue> queues, DeliveryLoad deliveryLoad)} with {@code Queue(String queue, long count,
 * Instant oldestSince, List<Long> aging)}, {@code DeliveryLoad(List<Person> people, long totalPeople)} and
 * {@code Person(String username, long ready, long out)} (see {@link #body}).
 */
class WorkQueueControllerTest {
    private static final String ROUTE = "/api/staff/work-queues";
    private static final List<String> NAMES = List.of("PLACED", "CONFIRMED", "READY_FOR_DELIVERY", "OUT_FOR_DELIVERY",
            "FAILED_DELIVERY", "REVIEW", "CASH_TO_RECORD", "REFUNDS", "REFUNDS_TO_SEND", "MESSAGES");

    private final WorkQueueService service = mock(WorkQueueService.class);
    private final MockMvc mvc = WebTestFixtures.catalogMvc(new WorkQueueController(service));

    /** The empty store of C3 at {@code asOf}, with the two people given (null for none). */
    private static WorkQueueViews.WorkQueues body(Instant asOf, List<WorkQueueViews.Person> people, long total) {
        var queues = new ArrayList<WorkQueueViews.Queue>();
        for (String name : NAMES) {
            queues.add(name.equals("MESSAGES") ? new WorkQueueViews.Queue(name, 3, null, null)
                    : new WorkQueueViews.Queue(name, 0, null, List.of(0L, 0L, 0L)));
        }
        queues.set(0, new WorkQueueViews.Queue("PLACED", 12, Instant.parse("2026-12-18T22:01:44.512Z"),
                List.of(12L, 0L, 0L)));
        return new WorkQueueViews.WorkQueues(asOf, List.of(24, 72), queues,
                new WorkQueueViews.DeliveryLoad(people, total));
    }

    private static WorkQueueViews.WorkQueues body(Instant asOf) {
        return body(asOf, List.of(), 0);
    }

    @ParameterizedTest
    @CsvSource({
            "2026-12-19T04:41:07Z",
            "2026-12-19T04:41:07.123Z",
            "2026-12-19T04:41:07.123456Z"
    })
    void serializesTheExactKeysInOrderWithNullsAndTheInstant(String asOf) throws Exception {
        when(service.read()).thenReturn(body(Instant.parse(asOf), List.of(
                new WorkQueueViews.Person("rider.karim", 2, 3), new WorkQueueViews.Person("rider.anika", 1, 2)), 2));

        var response = mvc.perform(get(ROUTE)).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(header().exists("X-Request-ID"))
                .andExpect(jsonPath("$.asOf").value(asOf))
                .andExpect(header().doesNotExist("Set-Cookie")).andReturn().getResponse();

        var mapper = JsonMapper.builder().build();
        var tree = mapper.readTree(response.getContentAsString());
        assertThat(new ArrayList<>(tree.propertyNames())).containsExactly("asOf", "agingBoundaryHours", "queues",
                "deliveryLoad");
        assertThat(new ArrayList<>(tree.get("queues").get(0).propertyNames())).containsExactly("queue", "count",
                "oldestSince", "aging");
        // The people and the boundaries, in order.
        assertThat(tree.get("deliveryLoad").toString()).isEqualTo("{\"people\":["
                + "{\"username\":\"rider.karim\",\"ready\":2,\"out\":3},"
                + "{\"username\":\"rider.anika\",\"ready\":1,\"out\":2}],\"totalPeople\":2}");
        assertThat(tree.get("agingBoundaryHours").toString()).isEqualTo("[24,72]");
        assertThat(tree.get("queues")).hasSize(10);
        // Null is serialized, never omitted (C2): an empty queue's oldestSince, and MESSAGES' oldestSince and aging.
        var confirmed = tree.get("queues").get(1);
        assertThat(confirmed.has("oldestSince")).isTrue();
        assertThat(confirmed.get("oldestSince").isNull()).isTrue();
        var messages = tree.get("queues").get(9);
        assertThat(new ArrayList<>(messages.propertyNames())).containsExactly("queue", "count", "oldestSince", "aging");
        assertThat(messages.get("oldestSince").isNull()).isTrue();
        assertThat(messages.get("aging").isNull()).isTrue();
        assertThat(mapper.readTree(response.getContentAsString()).get("queues").get(0)).isEqualTo(mapper.readTree("""
                {"queue":"PLACED","count":12,"oldestSince":"2026-12-18T22:01:44.512Z","aging":[12,0,0]}"""));
        verify(service).read();
    }

    static Stream<Named<MockHttpServletRequestBuilder>> queries() {
        // A request line ending in a bare "?" reaches the servlet with an empty, not an absent, query string.
        var bare = get(ROUTE).with(request -> {
            request.setQueryString("");
            return request;
        });
        var typed = Stream.of("?period=TODAY", "?from=2026-12-01&to=2026-12-10", "?page=0", "?tab=REVIEW",
                        "?queue=PLACED", "?customerId=1", "?include=customers", "?limit=100000", "?x", "?x=",
                        "?a=1&a=2", "?a=1&b=2")
                .map(query -> Named.of(query, get(ROUTE + query)));
        return Stream.concat(typed, Stream.of(Named.of("a bare ?", bare),
                Named.of("a value of 10,240 characters", get(ROUTE + "?q=" + "x".repeat(10_240)))));
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("queries")
    void refusesAnyQueryBeforeTheServiceIsRead(MockHttpServletRequestBuilder query) throws Exception {
        var response = mvc.perform(query).andExpect(status().isBadRequest())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.code").value("INVALID_REQUEST")).andReturn().getResponse();

        assertThat(response.getContentAsString()).doesNotContain("xxxx");
        verify(service, never()).read();
    }
}
