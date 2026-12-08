package bd.mediwish.order;

import bd.mediwish.auth.CurrentUserAuthentication.CurrentUser;
import bd.mediwish.user.UserProfile;
import bd.mediwish.user.UserRole;
import bd.mediwish.web.StaleUpdateException;
import bd.mediwish.web.WebTestFixtures;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.RequestBuilder;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

/** Ticket 34 U-B5: the three staff Order routes over a mocked service (contract 4.1 to 4.5). */
class StaffOrderControllerTest {
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final UUID ID = UUID.fromString("3f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10");
    private static final String DETAIL = "/api/staff/orders/" + ID;
    private static final String CONFIRM = DETAIL + "/confirm";
    private final UUID actor = UUID.randomUUID();
    private final StaffOrderService orders = mock(StaffOrderService.class);
    private MockMvc mvc;

    @BeforeEach
    void start() {
        var principal = new CurrentUser(actor, UUID.randomUUID(),
                new UserProfile("moderator.m", "01700000000", null, UserRole.MODERATOR), Set.of(UserRole.MODERATOR),
                Set.of("ROLE_MODERATOR"));
        SecurityContextHolder.getContext()
                .setAuthentication(UsernamePasswordAuthenticationToken.authenticated(principal, null, List.of()));
        mvc = WebTestFixtures.catalogMvc(new StaffOrderController(orders));
    }

    @AfterEach
    void stop() {
        SecurityContextHolder.clearContext();
    }

    // U-B5
    @Test
    void theQueueTheDetailAndTheConfirmAnswerTheContract() throws Exception {
        var item = StaffOrderViews.QueueItem.of(ID, "MW-7K3Q-92XD", Instant.parse("2026-12-08T04:42:10.123456Z"), true,
                "PLACED", true, "COD", new BigDecimal("67.25"));
        when(orders.queue("PLACED", 0)).thenReturn(new StaffOrderViews.QueuePage(List.of(item), 0, 20, 1));
        when(orders.queue(null, 3)).thenReturn(new StaffOrderViews.QueuePage(List.of(), 3, 20, 1));
        when(orders.detail(ID)).thenReturn(detail("PLACED", 0));
        when(orders.confirm(ID, 0, actor)).thenReturn(detail("CONFIRMED", 1));

        assertThat(ok(perform(get("/api/staff/orders").param("status", "PLACED"))).toString())
                .isEqualTo("{\"items\":[{\"id\":\"" + ID + "\",\"trackingNumber\":\"MW-7K3Q-92XD\","
                        + "\"placedAt\":\"2026-12-08T04:42:10.123456Z\",\"orderType\":\"GUEST\",\"status\":\"PLACED\","
                        + "\"review\":\"PENDING\",\"paymentMethod\":\"COD\",\"total\":\"67.25\"}],\"page\":0,"
                        + "\"size\":20,\"totalItems\":1}");
        assertThat(ok(perform(get("/api/staff/orders").param("page", "3"))).toString())
                .isEqualTo("{\"items\":[],\"page\":3,\"size\":20,\"totalItems\":1}");
        assertThat(ok(perform(get(DETAIL))).toString()).isEqualTo("{\"id\":\"" + ID + "\","
                + "\"trackingNumber\":\"MW-7K3Q-92XD\",\"version\":0,\"orderType\":\"GUEST\",\"status\":\"PLACED\","
                + "\"review\":\"PENDING\",\"payment\":{\"method\":\"COD\",\"state\":\"NOT_COLLECTED\"},"
                + "\"placedAt\":\"2026-12-08T04:42:10.123456Z\",\"lines\":[{\"name\":\"Napa Extra 500 mg\","
                + "\"genericName\":\"Paracetamol + Caffeine\",\"saleUnit\":\"Strip of 10 tablets\",\"quantity\":2,"
                + "\"unitPrice\":\"25.00\",\"lineTotal\":\"50.00\",\"requiresReview\":true}],"
                + "\"summary\":{\"items\":\"50.00\",\"saving\":\"0.00\",\"deliveryFee\":\"17.25\",\"total\":\"67.25\"},"
                + "\"delivery\":{\"recipientName\":\"Rahim Uddin\",\"mobile\":\"01711111111\","
                + "\"addressLine\":\"House 4, Road 2\",\"city\":\"Dhaka\"},"
                + "\"history\":[{\"status\":\"PLACED\",\"at\":\"2026-12-08T04:42:10.123456Z\",\"actor\":null}],\"guestAccess\":{\"credentialVersion\":1}}");
        var confirmed = ok(perform(post(CONFIRM).contentType("application/json").content("{\"version\":0}")));
        assertThat(confirmed.get("status").asString()).isEqualTo("CONFIRMED");
        assertThat(confirmed.get("version").asLong()).isEqualTo(1);
        verify(orders).confirm(ID, 0, actor);
    }

    // U-B5
    @Test
    void aBadQueryOrBodyIsAnInvalidRequestBeforeTheService() throws Exception {
        for (String[] query : new String[][] {{"status", "placed"}, {"status", ""}, {"page", "-1"}, {"page", "01"},
                {"size", "50"}, {"customerUserId", actor.toString()}}) {
            envelope(perform(get("/api/staff/orders").param(query[0], query[1])), 400, "INVALID_REQUEST");
        }
        envelope(perform(get("/api/staff/orders").param("status", "PLACED", "CONFIRMED")), 400, "INVALID_REQUEST");
        for (String body : new String[] {"", "{", "{}", "[]", "{\"version\":\"0\"}", "{\"version\":-1}",
                "{\"version\":1.5}", "{\"version\":0,\"note\":\"ok\"}"}) {
            envelope(perform(post(CONFIRM).contentType("application/json").content(body)), 400, "INVALID_REQUEST");
        }
        envelope(perform(post(CONFIRM).contentType("text/plain").content("{\"version\":0}")), 415, "INVALID_REQUEST");
        verifyNoInteractions(orders);
    }

    // U-B5
    @Test
    void aMalformedIdAndAnAbsentOrderAnswerTheSameNotFound() throws Exception {
        UUID absent = UUID.randomUUID();
        when(orders.detail(absent)).thenThrow(new OrderNotFoundException());
        when(orders.confirm(absent, 0, actor)).thenThrow(new OrderNotFoundException());

        JsonNode malformed = envelope(perform(get("/api/staff/orders/not-a-uuid")), 404, "NOT_FOUND");
        JsonNode upper = envelope(perform(get("/api/staff/orders/" + ID.toString().toUpperCase())), 404, "NOT_FOUND");
        JsonNode status = envelope(perform(get("/api/staff/orders/notification-status")), 404, "NOT_FOUND");
        JsonNode missing = envelope(perform(get("/api/staff/orders/" + absent)), 404, "NOT_FOUND");
        JsonNode confirmMalformed = envelope(perform(post("/api/staff/orders/MW-7K3Q-92XD/confirm")
                .contentType("application/json").content("{\"version\":0}")), 404, "NOT_FOUND");
        JsonNode confirmMissing = envelope(perform(post("/api/staff/orders/" + absent + "/confirm")
                .contentType("application/json").content("{\"version\":0}")), 404, "NOT_FOUND");
        for (JsonNode other : List.of(upper, status, missing, confirmMalformed, confirmMissing))
            assertThat(withoutRequestId(other)).isEqualTo(withoutRequestId(malformed));
        verify(orders).detail(absent);
        verify(orders).confirm(absent, 0, actor);
        verifyNoMoreInteractions(orders);
    }

    // U-B5
    @Test
    void aRefusedConfirmIsStaleUpdate() throws Exception {
        when(orders.confirm(ID, 3, actor)).thenThrow(new StaleUpdateException());
        JsonNode stale = envelope(perform(post(CONFIRM).contentType("application/json").content("{\"version\":3}")),
                409, "STALE_UPDATE");
        assertThat(stale.get("message").asString()).doesNotContain(ID.toString());
    }

    private static StaffOrderViews.OrderDetail detail(String status, long version) {
        var header = new StaffOrderViews.Header(ID, "MW-7K3Q-92XD", version, true, status, "COD",
                Instant.parse("2026-12-08T04:42:10.123456Z"),
                OrderHistoryViews.Summary.of(new BigDecimal("50.00"), BigDecimal.ZERO, new BigDecimal("17.25"),
                        new BigDecimal("67.25")),
                new OrderHistoryViews.Delivery("Rahim Uddin", "01711111111", "House 4, Road 2", "Dhaka"), 1);
        return StaffOrderViews.detail(header, List.of(StaffOrderViews.OrderLine.of("Napa Extra 500 mg",
                "Paracetamol + Caffeine", "Strip of 10 tablets", 2, new BigDecimal("25.00"), new BigDecimal("50.00"),
                true)), List.of());
    }

    private MockHttpServletResponse perform(RequestBuilder request) throws Exception {
        return mvc.perform(request).andReturn().getResponse();
    }

    private static JsonNode ok(MockHttpServletResponse response) throws Exception {
        return json(response, 200);
    }

    private static JsonNode json(MockHttpServletResponse response, int status) throws Exception {
        assertThat(response.getStatus()).isEqualTo(status);
        assertThat(response.getHeader("Cache-Control")).isEqualTo("no-store");
        assertThat(response.getHeader("Set-Cookie")).isNull();
        return JSON.readTree(response.getContentAsString());
    }

    private static JsonNode envelope(MockHttpServletResponse response, int status, String code) throws Exception {
        JsonNode body = json(response, status);
        assertThat(Set.copyOf(body.propertyNames())).containsExactlyInAnyOrder("code", "message", "requestId");
        assertThat(body.get("code").asString()).isEqualTo(code);
        assertThat(body.get("requestId").asString()).isEqualTo(response.getHeader("X-Request-ID"));
        return body;
    }

    private static String withoutRequestId(JsonNode body) {
        return body.toString().replace(body.get("requestId").asString(), "");
    }
}
