package bd.mediwish.order;

import bd.mediwish.auth.CurrentUserAuthentication.CurrentUser;
import bd.mediwish.user.UserProfile;
import bd.mediwish.user.UserRole;
import bd.mediwish.auth.InvalidRequestException;
import bd.mediwish.catalog.CatalogAccessDeniedException;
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
import java.time.LocalDate;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

/**
 * Ticket 34 U-B5, 35 U-B6, 36 U-B6, 37 U-B6, 39 U-B8, 41 U-B6, 42 U-B5 and 43 U-B6: the staff Order routes over a
 * mocked service. The queue and detail answer the contract; every command passes its parsed body and the actor. A bad
 * body, media type or id stops before the service. No error echoes an entered text, amount or Order id, and the
 * own-Order refund refusal is answered as a wrong role.
 */
class StaffOrderControllerTest {
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final UUID ID = UUID.fromString("3f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10");
    private static final UUID PERSON = UUID.fromString("0b6f6c55-2c1e-4d4e-9b1a-6d0f3c2e1a77");
    private static final String DETAIL = "/api/staff/orders/" + ID;
    private static final String CONFIRM = DETAIL + "/confirm";
    private static final String REFUND_REVIEW = DETAIL + "/refund/review";
    private static final String REFUND_RECORD = DETAIL + "/refund/record";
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

    // Ticket 34 U-B5; the filters are those of Tickets 35, 36, 37, 42 and 52
    @Test
    void theQueueAndTheDetailAnswerTheContract() throws Exception {
        var item = StaffOrderViews.QueueItem.of(ID, "MW-7K3Q-92XD", Instant.parse("2026-12-08T04:42:10.123456Z"), true,
                "PLACED", false, ReviewState.PENDING, "COD", new BigDecimal("67.25"));
        when(orders.queue("PLACED", false, false, false, null, 0))
                .thenReturn(new StaffOrderViews.QueuePage(List.of(item), 0, 20, 1));
        when(orders.queue(null, false, false, false, null, 3)).thenReturn(page(3, 61));
        when(orders.queue(null, true, false, false, null, 1)).thenReturn(page(1, 23));
        when(orders.queue(null, false, true, false, null, 2)).thenReturn(page(2, 41));
        when(orders.queue(null, false, false, true, null, 0)).thenReturn(page(0, 5));
        when(orders.queue(null, false, false, false, "PENDING", 1)).thenReturn(page(1, 21));
        when(orders.queue(null, false, false, false, "APPROVED", 1)).thenReturn(page(1, 24));
        when(orders.detail(ID, actor)).thenReturn(detail("PLACED", 0));

        assertThat(ok(perform(get("/api/staff/orders").param("status", "PLACED"))).toString())
                .isEqualTo("{\"items\":[{\"id\":\"" + ID + "\",\"trackingNumber\":\"MW-7K3Q-92XD\","
                        + "\"placedAt\":\"2026-12-08T04:42:10.123456Z\",\"orderType\":\"GUEST\",\"status\":\"PLACED\","
                        + "\"cancellationRequested\":false,\"review\":\"PENDING\",\"paymentMethod\":\"COD\",\"total\":\"67.25\"}],\"page\":0,"
                        + "\"size\":20,\"totalItems\":1}");
        for (String[] row : new String[][] {{"page=3", "3", "61"}, {"review=PENDING&page=1", "1", "23"},
                {"collection=DUE&page=2", "2", "41"}, {"messages=FAILED", "0", "5"},
                {"refund=PENDING&page=1", "1", "21"}, {"refund=APPROVED&page=1", "1", "24"}}) {
            var request = get("/api/staff/orders");
            for (String pair : row[0].split("&")) request.param(pair.split("=")[0], pair.split("=")[1]);
            assertThat(ok(perform(request)).toString()).as(row[0]).isEqualTo(
                    "{\"items\":[],\"page\":" + row[1] + ",\"size\":20,\"totalItems\":" + row[2] + "}");
        }
        assertThat(ok(perform(get(DETAIL))).toString()).isEqualTo("{\"id\":\"" + ID + "\","
                + "\"trackingNumber\":\"MW-7K3Q-92XD\",\"version\":0,\"revision\":1,\"orderType\":\"GUEST\","
                + "\"status\":\"PLACED\",\"review\":\"PENDING\",\"payment\":{\"method\":\"COD\",\"state\":\"NOT_COLLECTED\","
                + "\"payable\":\"67.25\",\"collected\":\"0.00\",\"excess\":\"0.00\",\"collections\":[],"
                + "\"refunded\":\"0.00\",\"openRefund\":\"0.00\",\"refundable\":\"0.00\",\"minApproval\":null,"
                + "\"ownOrder\":false,\"refunds\":[]},"
                + "\"placedAt\":\"2026-12-08T04:42:10.123456Z\",\"lines\":[{\"line\":1,\"name\":\"Napa Extra 500 mg\","
                + "\"genericName\":\"Paracetamol + Caffeine\",\"saleUnit\":\"Strip of 10 tablets\",\"quantity\":2,"
                + "\"originalQuantity\":2,\"unitPrice\":\"25.00\",\"lineTotal\":\"50.00\","
                + "\"originalLineTotal\":\"50.00\",\"requiresReview\":true}],"
                + "\"summary\":{\"items\":\"50.00\",\"saving\":\"0.00\",\"deliveryFee\":\"17.25\","
                + "\"total\":\"67.25\",\"originalTotal\":\"67.25\"},"
                + "\"delivery\":{\"recipientName\":\"Rahim Uddin\",\"mobile\":\"01711111111\","
                + "\"addressLine\":\"House 4, Road 2\",\"city\":\"Dhaka\"},"
                + "\"history\":[{\"status\":\"PLACED\",\"at\":\"2026-12-08T04:42:10.123456Z\",\"actor\":null,"
                + "\"note\":null,\"byCustomer\":false}],\"revisions\":[],\"reviews\":[],"
                + "\"deliveryPerson\":null,\"assignments\":[],"
                + "\"cancellationRequest\":null,\"guestAccess\":{\"credentialVersion\":1}}");
    }

    // One row per command route: two routes calling one service method would otherwise pass unnoticed.
    @Test
    void everyCommandPassesItsParsedBodyAndTheActorAndAnswersTheDetail() throws Exception {
        long version = 20;
        for (Route route : routes()) {
            when(route.call().apply(orders)).thenReturn(detail("PLACED", ++version));

            JsonNode answer = ok(perform(command(route.path(), route.body())));

            assertThat(answer.get("version").asLong()).as(route.path()).isEqualTo(version);
            route.call().apply(verify(orders));
        }
        verifyNoMoreInteractions(orders);
    }

    // Contract 4.4; the body shapes are in StaffOrderRequestsTest
    @Test
    void everyCommandRefusesABadBodyMediaTypeOrIdBeforeTheService() throws Exception {
        for (Route route : routes()) {
            JsonNode refused = envelope(perform(command(route.path(), route.badBody())), 400, "INVALID_REQUEST");
            assertThat(withoutRequestId(refused)).as(route.path()).doesNotContain("Secret", "9876");
            envelope(perform(post(DETAIL + route.path()).contentType("text/plain").content(route.body())), 415,
                    "INVALID_REQUEST");
            envelope(perform(post("/api/staff/orders/NOT-A-UUID" + route.path()).contentType("application/json")
                    .content(route.body())), 404, "NOT_FOUND");
        }
        for (String unread : new String[] {"", "{"}) {
            envelope(perform(post(CONFIRM).contentType("application/json").content(unread)), 400, "INVALID_REQUEST");
        }
        verifyNoInteractions(orders);
    }

    // Ticket 34 U-B5; the query table is in StaffOrderRequestsTest
    @Test
    void aBadQueryIsInvalidBeforeTheService() throws Exception {
        envelope(perform(get("/api/staff/orders").param("status", "placed")), 400, "INVALID_REQUEST");
        envelope(perform(get("/api/staff/orders").param("status", "PLACED", "CONFIRMED")), 400, "INVALID_REQUEST");
        envelope(perform(get("/api/staff/orders").param("customerUserId", actor.toString())), 400, "INVALID_REQUEST");
        verifyNoInteractions(orders);
    }

    @Test
    void aRefusedCommandAnswersItsStatusWithoutEchoingTheBody() throws Exception {
        for (Route route : routes()) {
            route.call().apply(doThrow(new StaleUpdateException()).when(orders));
            assertNoEcho(route, envelope(perform(command(route.path(), route.body())), 409, "STALE_UPDATE"));

            route.call().apply(doThrow(new OrderNotFoundException()).when(orders));
            assertNoEcho(route, envelope(perform(command(route.path(), route.body())), 404, "NOT_FOUND"));

            // Only these commands have a rule the service checks on the locked Order.
            if (route.serviceMayRefuseTheBody()) {
                route.call().apply(doThrow(new InvalidRequestException()).when(orders));
                assertNoEcho(route, envelope(perform(command(route.path(), route.body())), 400, "INVALID_REQUEST"));
            }
        }
    }

    // Ticket 34 U-B5: the upper-case id proves the shared lower-case canonical parser is used
    @Test
    void aMalformedIdAndAnAbsentOrderAnswerTheSameNotFound() throws Exception {
        UUID absent = UUID.randomUUID();
        when(orders.detail(absent, actor)).thenThrow(new OrderNotFoundException());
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
        verify(orders).detail(absent, actor);
        verify(orders).confirm(absent, 0, actor);
        verifyNoMoreInteractions(orders);
    }

    // Ticket 35 (A4, D7, OD13) and 36: the answer must not reveal that the Order is the staff member's own
    @Test
    void anOwnOrderRefundRefusalIsTheWrongRoleBody() throws Exception {
        when(orders.detail(ID, actor)).thenThrow(new CatalogAccessDeniedException());
        JsonNode wrongRole = envelope(perform(get(DETAIL)), 403, "ACCESS_DENIED");

        for (Route route : routes()) {
            if (!(DETAIL + route.path()).equals(REFUND_REVIEW) && !(DETAIL + route.path()).equals(REFUND_RECORD)) {
                continue;
            }
            route.call().apply(doThrow(new OwnOrderRefundReviewException()).when(orders));
            JsonNode own = envelope(perform(command(route.path(), route.body())), 403, "ACCESS_DENIED");
            assertThat(withoutRequestId(own)).as(route.path()).isEqualTo(withoutRequestId(wrongRole))
                    .doesNotContain("Secret");
        }
    }

    /**
     * A command route: a good body, a bad one with a secret text (and an amount where the route takes money), the
     * amount of the good body if it has one, and the service call the good body must become.
     */
    private record Route(String path, String body, String badBody, String amount, boolean serviceMayRefuseTheBody,
                         Function<StaffOrderService, StaffOrderViews.OrderDetail> call) {}

    private List<Route> routes() {
        var collectedAt = Instant.parse("2026-12-08T05:00:00Z");
        var revision = new StaffOrderRequests.Revise(4, List.of(new RevisionRules.Change(1, 0),
                new RevisionRules.Change(2, 1)), "Secret agreement");
        var request = new StaffOrderRequests.RequestCancellation(8, CancellationRules.Reason.CUSTOMER_REQUEST,
                "Secret request note");
        var coordination = new StaffOrderRequests.CoordinationNote(9, "Secret coordination note");
        var approval = new StaffOrderRequests.Review(14, StaffOrderRequests.Outcome.APPROVE, new BigDecimal("0.01"),
                "Secret reason");
        var rejection = new StaffOrderRequests.Review(15, StaffOrderRequests.Outcome.REJECT, null, "Secret reason");
        var refund = new StaffOrderRequests.RefundRecordBody(21, new BigDecimal("1.00"), LocalDate.of(2026, 12, 13),
                "Secret ref", null);
        String dispatchBad = "{\"version\":4,\"deliveryPersonId\":\"Secret\"}";
        return List.of(
                new Route("/confirm", "{\"version\":0}", "{\"version\":0,\"note\":\"Secret\"}", null, false,
                        s -> s.confirm(ID, 0, actor)),
                new Route("/approve", "{\"version\":0}", "{\"version\":0,\"note\":\"Secret\"}", null, false,
                        s -> s.approve(ID, 0, actor)),
                new Route("/reject", "{\"version\":1,\"reason\":\"  Secret check \"}",
                        "{\"version\":0,\"reason\":\"Secret\",\"partial\":true}", null, false,
                        s -> s.reject(ID, 1, "Secret check", actor)),
                new Route("/ready", "{\"version\":4,\"deliveryPersonId\":\"" + PERSON + "\"}", dispatchBad, null,
                        false, s -> s.ready(ID, 4, PERSON, actor)),
                new Route("/assignment", "{\"version\":5,\"deliveryPersonId\":\"" + PERSON + "\"}", dispatchBad, null,
                        false, s -> s.reassign(ID, 5, PERSON, actor)),
                new Route("/retry", "{\"version\":9,\"deliveryPersonId\":\"" + PERSON + "\"}", dispatchBad, null,
                        false, s -> s.retry(ID, 9, PERSON, actor)),
                new Route("/returned", "{\"version\":9}", "{\"version\":9,\"note\":\"Secret\"}", null, false,
                        s -> s.returned(ID, 9, actor)),
                new Route("/failed", "{\"version\":8,\"note\":\"  Secret: nobody home.\\n\"}",
                        "{\"version\":8,\"note\":\"Secret\",\"reason\":\"y\"}", null, false,
                        s -> s.recordFailed(ID, 8, "Secret: nobody home.", actor)),
                new Route("/cancel", "{\"version\":3,\"reason\":\" Secret call \"}",
                        "{\"version\":3,\"note\":\"Secret\"}", null, false,
                        s -> s.cancel(ID, 3, "Secret call", actor)),
                new Route("/revise", "{\"version\":4,\"changes\":[{\"line\":1,\"quantity\":0},"
                        + "{\"line\":2,\"quantity\":1}],\"note\":\"  Secret agreement \"}",
                        "{\"version\":0,\"changes\":[{\"line\":1,\"quantity\":99}],\"note\":\"Secret\"}", null, true,
                        s -> s.revise(ID, revision, actor)),
                new Route("/cancellation-request",
                        "{\"version\":8,\"reason\":\"CUSTOMER_REQUEST\",\"note\":\"  Secret request note \"}",
                        "{\"version\":0,\"reason\":\"store_caused\",\"note\":\"Secret\"}", null, false,
                        s -> s.recordCancellationRequest(ID, request, actor)),
                new Route("/cancellation-request/notes",
                        "{\"version\":9,\"note\":\" Secret coordination note \"}",
                        "{\"version\":0,\"note\":\"Secret\",\"reason\":\"STORE_CAUSED\"}", null, false,
                        s -> s.addCoordinationNote(ID, coordination, actor)),
                new Route("/collection", "{\"version\":12,\"amount\":\"316\","
                        + "\"collectedAt\":\"2026-12-08T05:00:00Z\",\"note\":\" Secret note \"}",
                        "{\"version\":12,\"amount\":\"9876.543\",\"collectedAt\":\"2026-12-08T05:00:00Z\","
                                + "\"note\":\"Secret\"}", "316", true,
                        s -> s.recordCollection(ID, 12, new BigDecimal("316.00"), collectedAt, "Secret note", actor)),
                new Route("/collection/void", "{\"version\":13,\"reason\":\"  Secret reason \"}",
                        "{\"version\":13,\"reason\":\"Secret\",\"amount\":\"9876.543\"}", null, true,
                        s -> s.voidCollection(ID, 13, "Secret reason", actor)),
                new Route("/refund/review", "{\"version\":14,\"outcome\":\"APPROVE\",\"amount\":\"0.01\","
                        + "\"reason\":\" Secret reason \"}",
                        "{\"version\":1,\"outcome\":\"REJECT\",\"amount\":\"9876.00\",\"reason\":\"Secret\"}", "0.01",
                        true, s -> s.reviewRefund(ID, approval, actor)),
                new Route("/refund/review", "{\"version\":15,\"outcome\":\"REJECT\",\"reason\":\"Secret reason\"}",
                        "{\"version\":1,\"outcome\":\"APPROVE\",\"reason\":\"Secret 9876\"}", null, true,
                        s -> s.reviewRefund(ID, rejection, actor)),
                new Route("/refund/record", "{\"version\":21,\"amount\":\"1.00\",\"refundedOn\":\"2026-12-13\","
                        + "\"reference\":\" Secret ref \",\"note\":null}",
                        "{\"version\":1,\"amount\":\"9876.00\",\"refundedOn\":\"2026-02-30\","
                                + "\"reference\":\"Secret ref\",\"note\":null}", "1.00", true,
                        s -> s.recordRefund(ID, refund, actor)));
    }

    private static RequestBuilder command(String path, String body) {
        return post(DETAIL + path).contentType("application/json").content(body);
    }

    private static void assertNoEcho(Route route, JsonNode error) {
        assertThat(withoutRequestId(error)).as(route.path()).doesNotContain("Secret", ID.toString());
        if (route.amount() != null) {
            assertThat(withoutRequestId(error)).as(route.path()).doesNotContain(route.amount());
        }
    }

    private static StaffOrderViews.QueuePage page(int page, long total) {
        return new StaffOrderViews.QueuePage(List.of(), page, 20, total);
    }

    private static StaffOrderViews.OrderDetail detail(String status, long version) {
        var header = new StaffOrderViews.Header(ID, "MW-7K3Q-92XD", version, true, status, "COD",
                Instant.parse("2026-12-08T04:42:10.123456Z"),
                OrderHistoryViews.Summary.of(new BigDecimal("50.00"), BigDecimal.ZERO, new BigDecimal("17.25"),
                        new BigDecimal("67.25"), new BigDecimal("67.25")),
                new OrderHistoryViews.Delivery("Rahim Uddin", "01711111111", "House 4, Road 2", "Dhaka"), 1, 1, 1,
                null, null, null);
        return StaffOrderViews.detail(header, List.of(StaffOrderViews.OrderLine.of(1, "Napa Extra 500 mg",
                "Paracetamol + Caffeine", "Strip of 10 tablets", 2, 2, new BigDecimal("25.00"),
                new BigDecimal("50.00"), new BigDecimal("50.00"), true)), List.of(), List.of(), List.of(), List.of(),
                List.of(), List.of(), () -> false, null);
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
