package bd.mediwish.order;

import bd.mediwish.auth.CurrentUserAuthentication.CurrentUser;
import bd.mediwish.user.UserProfile;
import bd.mediwish.user.UserRole;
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
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

/**
 * Ticket 33 U-B6: the two history routes over a mocked service (contract 4.2 to 4.4). Ticket 35 U-B6: the refund
 * request route (A1, A2, A4): path id before body, exact body, the stripped reason passed on and never echoed.
 */
class OrderHistoryControllerTest {
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final UUID ID = UUID.fromString("3f2a9c1e-7b4d-4e8a-9c21-5d6e7f8a9b0c");
    private final UUID owner = UUID.randomUUID();
    private final OrderHistoryService history = mock(OrderHistoryService.class);
    private final RefundService refunds = mock(RefundService.class);
    private MockMvc mvc;

    @BeforeEach
    void start() {
        var principal = new CurrentUser(owner, UUID.randomUUID(),
                new UserProfile("synthetic", "01700000000", null, UserRole.CUSTOMER), Set.of(UserRole.CUSTOMER),
                Set.of("ROLE_CUSTOMER"));
        SecurityContextHolder.getContext()
                .setAuthentication(UsernamePasswordAuthenticationToken.authenticated(principal, null, List.of()));
        mvc = WebTestFixtures.catalogMvc(new OrderHistoryController(history, refunds));
    }

    @AfterEach
    void stop() {
        SecurityContextHolder.clearContext();
    }

    // U-B6
    @Test
    void theListAndTheDetailAnswerThePrincipalsOrders() throws Exception {
        var item = OrderHistoryViews.OrderListItem.of(ID, "MW-7K3Q-92XD", "PLACED",
                Instant.parse("2026-12-06T09:15:30.123456Z"), new BigDecimal("206.25"));
        when(history.page(owner, 0)).thenReturn(new OrderHistoryViews.OrderPage(List.of(item), 0, 20, 1));
        when(history.page(owner, 2)).thenReturn(new OrderHistoryViews.OrderPage(List.of(), 2, 20, 1));
        var detail = new OrderHistoryViews.OrderDetail(ID, "MW-7K3Q-92XD", "PLACED", "SELF_SERVICE", "COD",
                "2026-12-06T09:15:30.123456Z", List.of(OrderHistoryViews.OrderLine.of("Napa Extra 500",
                "Strip of 10 tablets", 2, 3, new BigDecimal("27.00"), new BigDecimal("54.00"))),
                OrderHistoryViews.Summary.of(new BigDecimal("54.00"), BigDecimal.ZERO, new BigDecimal("17.25"),
                        new BigDecimal("71.25"), new BigDecimal("98.25")),
                new OrderHistoryViews.Delivery("Rahim Uddin", "01712345678", "House 12", "Dhaka"),
                OrderHistoryViews.CustomerPayment.NONE);
        when(history.detail(owner, ID)).thenReturn(detail);

        assertThat(ok(perform(get("/api/user/me/orders"))).toString()).isEqualTo("{\"items\":[{\"id\":\"" + ID
                + "\",\"trackingNumber\":\"MW-7K3Q-92XD\",\"status\":\"PLACED\","
                + "\"placedAt\":\"2026-12-06T09:15:30.123456Z\",\"total\":\"206.25\"}],\"page\":0,\"size\":20,"
                + "\"totalItems\":1}");
        assertThat(ok(perform(get("/api/user/me/orders").param("page", "2"))).toString())
                .isEqualTo("{\"items\":[],\"page\":2,\"size\":20,\"totalItems\":1}");
        assertThat(ok(perform(get("/api/user/me/orders/" + ID))).toString()).isEqualTo("{\"id\":\"" + ID
                + "\",\"trackingNumber\":\"MW-7K3Q-92XD\",\"status\":\"PLACED\",\"cancellation\":\"SELF_SERVICE\","
                + "\"paymentMethod\":\"COD\","
                + "\"placedAt\":\"2026-12-06T09:15:30.123456Z\",\"lines\":[{\"name\":\"Napa Extra 500\","
                + "\"saleUnit\":\"Strip of 10 tablets\",\"quantity\":2,\"originalQuantity\":3,\"unitPrice\":\"27.00\","
                + "\"lineTotal\":\"54.00\"}],\"summary\":{\"items\":\"54.00\",\"saving\":\"0.00\","
                + "\"deliveryFee\":\"17.25\",\"total\":\"71.25\",\"originalTotal\":\"98.25\"},"
                + "\"delivery\":{\"recipientName\":\"Rahim Uddin\",\"mobile\":\"01712345678\",\"addressLine\":\"House 12\","
                + "\"city\":\"Dhaka\"},\"payment\":{\"paid\":null,\"refunded\":\"0.00\",\"canRequestRefund\":false,\"refund\":null}}");
        // A detail query key is ignored; nothing is read from it.
        ok(perform(get("/api/user/me/orders/" + ID).param("userId", UUID.randomUUID().toString())));
        verify(history, times(2)).detail(owner, ID);
    }

    // U-B6
    @Test
    void aBadPageIsAnInvalidRequestBeforeTheService() throws Exception {
        for (String[] query : new String[][] {{"page", "-1"}, {"page", "01"}, {"page", ""}, {"page", "abc"},
                {"userId", owner.toString()}, {"size", "50"}, {"sort", "placedAt"}}) {
            envelope(perform(get("/api/user/me/orders").param(query[0], query[1])), 400, "INVALID_REQUEST");
        }
        envelope(perform(get("/api/user/me/orders").param("page", "0", "1")), 400, "INVALID_REQUEST");
        verifyNoInteractions(history);
    }

    // U-B6
    @Test
    void aMalformedIdAndAnAbsentOrderAnswerTheSameNotFound() throws Exception {
        UUID absent = UUID.randomUUID();
        when(history.detail(owner, absent)).thenThrow(new OrderNotFoundException());

        JsonNode malformed = envelope(perform(get("/api/user/me/orders/not-a-uuid")), 404, "NOT_FOUND");
        JsonNode upper = envelope(perform(get("/api/user/me/orders/" + ID.toString().toUpperCase())), 404, "NOT_FOUND");
        JsonNode missing = envelope(perform(get("/api/user/me/orders/" + absent)), 404, "NOT_FOUND");
        assertThat(withoutRequestId(malformed)).isEqualTo(withoutRequestId(missing)).isEqualTo(withoutRequestId(upper));
        verify(history).detail(owner, absent);
        verifyNoMoreInteractions(history);
    }

    // Ticket 35 U-B6 (A1, A2, A4)
    @Test
    void aRefundRequestPassesTheStrippedReasonAndAnswersTheDetail() throws Exception {
        var detail = new OrderHistoryViews.OrderDetail(ID, "MW-7K3Q-92XD", "DELIVERED", "NONE", "COD",
                "2026-12-06T09:15:30.123456Z", List.of(), new OrderHistoryViews.Summary("54.00", "0.00", "17.25",
                "71.25", "71.25"), new OrderHistoryViews.Delivery("Rahim Uddin", "01712345678", "House 12", "Dhaka"),
                new OrderHistoryViews.CustomerPayment("71.25", "0.00", false, null));
        when(refunds.submitAccount(owner, ID, "Wrong strip")).thenReturn(detail);

        JsonNode answer = ok(perform(post(refundPath(ID)).contentType("application/json")
                .content("{\"reason\":\"  Wrong strip \"}")));
        assertThat(answer.get("payment").get("paid").asString()).isEqualTo("71.25");
        verify(refunds).submitAccount(owner, ID, "Wrong strip");
        verifyNoMoreInteractions(refunds);
        verifyNoInteractions(history);
    }

    // Ticket 35 U-B6 (A4, D7): the path id before the body, the body before the service; refusals are bounded
    @Test
    void refundRequestRefusalsAreBoundedAndNeverEchoTheReason() throws Exception {
        envelope(perform(post("/api/user/me/orders/not-a-uuid/refund-request").contentType("application/json")
                .content("{}")), 404, "NOT_FOUND");
        for (String bad : new String[] {"{}", "[]", "null", "{\"reason\":\"\"}", "{\"reason\":\"  \"}",
                "{\"reason\":7}", "{\"reason\":null}", "{\"reason\":\"x\",\"amount\":\"9876.00\"}",
                "{\"reason\":\"" + "n".repeat(501) + "\"}", "{\"reason\":\"a\\u0007b\"}"}) {
            JsonNode refused = envelope(perform(post(refundPath(ID)).contentType("application/json").content(bad)),
                    400, "INVALID_REQUEST");
            assertThat(withoutRequestId(refused)).as(bad).doesNotContain("nnnn", "9876");
        }
        envelope(perform(post(refundPath(ID)).contentType("text/plain").content("{\"reason\":\"x\"}")), 415,
                "INVALID_REQUEST");
        verifyNoInteractions(refunds, history);

        UUID absent = UUID.randomUUID();
        when(refunds.submitAccount(owner, absent, "Secret reason")).thenThrow(new OrderNotFoundException());
        when(refunds.submitAccount(owner, ID, "Secret reason")).thenThrow(new bd.mediwish.web.StaleUpdateException());
        JsonNode missing = envelope(perform(post(refundPath(absent)).contentType("application/json")
                .content("{\"reason\":\"Secret reason\"}")), 404, "NOT_FOUND");
        JsonNode malformed = envelope(perform(get("/api/user/me/orders/not-a-uuid")), 404, "NOT_FOUND");
        assertThat(withoutRequestId(missing)).isEqualTo(withoutRequestId(malformed));
        assertThat(envelope(perform(post(refundPath(ID)).contentType("application/json")
                .content("{\"reason\":\"Secret reason\"}")), 409, "STALE_UPDATE").toString())
                .doesNotContain("Secret");
    }

    private static String refundPath(UUID orderId) {
        return "/api/user/me/orders/" + orderId + "/refund-request";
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
