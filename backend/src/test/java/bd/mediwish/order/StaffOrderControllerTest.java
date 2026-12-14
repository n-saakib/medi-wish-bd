package bd.mediwish.order;

import bd.mediwish.auth.CurrentUserAuthentication.CurrentUser;
import bd.mediwish.user.UserProfile;
import bd.mediwish.user.UserRole;
import bd.mediwish.auth.InvalidRequestException;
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

/**
 * Ticket 35 U-B6: the Refunds queue key and the refund review route, with the own-Order refusal answered as a wrong
 * role. Ticket 34 U-B5: the three staff Order routes over a mocked service (contract 4.1 to 4.5). Ticket 37 U-B6: the Review
 * queue key and the approve and reject commands (status codes, {@code no-store}, envelopes). Ticket 41 U-B6: retry,
 * returned and the staff failed attempt, with the stripped note passed on and never echoed in an error. Ticket 42
 * U-B5: the Cash to record filter and the collection record and void commands (C2, C3, C5), with bad bodies refused
 * before the service and the note, reason and amount never echoed in an error. Ticket 43 U-B6: the cancellation request
 * and coordination note commands answer the detail with the request, refuse bad bodies and media types before the
 * service, and never echo a note in a 409 or 404.
 */
class StaffOrderControllerTest {
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final UUID ID = UUID.fromString("3f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10");
    private static final String DETAIL = "/api/staff/orders/" + ID;
    private static final String CONFIRM = DETAIL + "/confirm";
    private static final String APPROVE = DETAIL + "/approve";
    private static final String REJECT = DETAIL + "/reject";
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

    // U-B5
    @Test
    void theQueueTheDetailAndTheConfirmAnswerTheContract() throws Exception {
        var item = StaffOrderViews.QueueItem.of(ID, "MW-7K3Q-92XD", Instant.parse("2026-12-08T04:42:10.123456Z"), true,
                "PLACED", false, ReviewState.PENDING, "COD", new BigDecimal("67.25"));
        when(orders.queue("PLACED", false, false, false, null, 0))
                .thenReturn(new StaffOrderViews.QueuePage(List.of(item), 0, 20, 1));
        when(orders.queue(null, false, false, false, null, 3)).thenReturn(new StaffOrderViews.QueuePage(List.of(), 3, 20, 1));
        when(orders.detail(ID, actor)).thenReturn(detail("PLACED", 0));
        when(orders.confirm(ID, 0, actor)).thenReturn(detail("CONFIRMED", 1));

        assertThat(ok(perform(get("/api/staff/orders").param("status", "PLACED"))).toString())
                .isEqualTo("{\"items\":[{\"id\":\"" + ID + "\",\"trackingNumber\":\"MW-7K3Q-92XD\","
                        + "\"placedAt\":\"2026-12-08T04:42:10.123456Z\",\"orderType\":\"GUEST\",\"status\":\"PLACED\","
                        + "\"cancellationRequested\":false,\"review\":\"PENDING\",\"paymentMethod\":\"COD\",\"total\":\"67.25\"}],\"page\":0,"
                        + "\"size\":20,\"totalItems\":1}");
        assertThat(ok(perform(get("/api/staff/orders").param("page", "3"))).toString())
                .isEqualTo("{\"items\":[],\"page\":3,\"size\":20,\"totalItems\":1}");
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
        var confirmed = ok(perform(post(CONFIRM).contentType("application/json").content("{\"version\":0}")));
        assertThat(confirmed.get("status").asString()).isEqualTo("CONFIRMED");
        assertThat(confirmed.get("version").asLong()).isEqualTo(1);
        verify(orders).confirm(ID, 0, actor);
    }

    // U-B6
    @Test
    void theReviewQueueApproveAndRejectAnswerTheContract() throws Exception {
        when(orders.queue(null, true, false, false, null, 1)).thenReturn(new StaffOrderViews.QueuePage(List.of(), 1, 20, 3));
        when(orders.approve(ID, 0, actor)).thenReturn(detail("PLACED", 1, List.of(
                StaffOrderViews.ReviewEntry.of("APPROVED", 1, Instant.parse("2026-12-08T05:00:00Z"), "moderator.m",
                        null))));
        when(orders.reject(ID, 1, "Synthetic: needs a check", actor)).thenReturn(detail("CANCELLED", 2, List.of(
                StaffOrderViews.ReviewEntry.of("REJECTED", 1, Instant.parse("2026-12-08T06:00:00Z"), "moderator.m",
                        "Synthetic: needs a check"))));

        assertThat(ok(perform(get("/api/staff/orders").param("review", "PENDING").param("page", "1"))).toString())
                .isEqualTo("{\"items\":[],\"page\":1,\"size\":20,\"totalItems\":3}");
        var approved = ok(perform(post(APPROVE).contentType("application/json").content("{\"version\":0}")));
        assertThat(approved.get("review").asString()).isEqualTo("APPROVED");
        assertThat(approved.get("reviews").toString()).isEqualTo("[{\"decision\":\"APPROVED\",\"contentsRevision\":1,"
                + "\"at\":\"2026-12-08T05:00:00Z\",\"actor\":\"moderator.m\",\"reason\":null}]");
        var rejected = ok(perform(post(REJECT).contentType("application/json")
                .content("{\"version\":1,\"reason\":\"  Synthetic: needs a check \"}")));
        assertThat(rejected.get("status").asString()).isEqualTo("CANCELLED");
        assertThat(rejected.get("review").asString()).isEqualTo("REJECTED");
        assertThat(rejected.get("reviews").get(0).get("reason").asString()).isEqualTo("Synthetic: needs a check");
        verify(orders).queue(null, true, false, false, null, 1);
        verify(orders).approve(ID, 0, actor);
        verify(orders).reject(ID, 1, "Synthetic: needs a check", actor);
        verifyNoMoreInteractions(orders);
    }

    // U-B6
    @Test
    void badReviewQueriesAndBodiesAreInvalidRequestsBeforeTheService() throws Exception {
        envelope(perform(get("/api/staff/orders").param("review", "APPROVED")), 400, "INVALID_REQUEST");
        envelope(perform(get("/api/staff/orders").param("review", "PENDING").param("status", "PLACED")), 400,
                "INVALID_REQUEST");
        envelope(perform(get("/api/staff/orders").param("review", "PENDING", "PENDING")), 400, "INVALID_REQUEST");
        envelope(perform(get("/api/staff/orders").param("status", "CANCELLED")), 400, "INVALID_REQUEST");
        for (String body : new String[] {"", "{", "{}", "{\"version\":-1}", "{\"version\":0,\"note\":\"ok\"}",
                "{\"version\":0,\"lines\":[1]}"}) {
            envelope(perform(post(APPROVE).contentType("application/json").content(body)), 400, "INVALID_REQUEST");
        }
        for (String body : new String[] {"{\"version\":0}", "{\"version\":0,\"reason\":\"   \"}",
                "{\"version\":0,\"reason\":\"" + "r".repeat(501) + "\"}", "{\"version\":0,\"reason\":null}",
                "{\"version\":0,\"reason\":\"a\\u0000b\"}", "{\"version\":0,\"reason\":\"x\",\"partial\":true}"}) {
            JsonNode refused = envelope(perform(post(REJECT).contentType("application/json").content(body)), 400,
                    "INVALID_REQUEST");
            assertThat(refused.toString()).doesNotContain("rrrr");
        }
        envelope(perform(post(APPROVE).contentType("text/plain").content("{\"version\":0}")), 415, "INVALID_REQUEST");
        envelope(perform(post(REJECT).contentType("text/plain").content("{\"version\":0,\"reason\":\"x\"}")), 415,
                "INVALID_REQUEST");
        verifyNoInteractions(orders);
    }

    // U-B6
    @Test
    void refusedOrUnknownReviewCommandsAreStaleOrNotFound() throws Exception {
        UUID absent = UUID.randomUUID();
        when(orders.approve(ID, 3, actor)).thenThrow(new StaleUpdateException());
        when(orders.reject(ID, 3, "Synthetic reason", actor)).thenThrow(new StaleUpdateException());
        when(orders.approve(absent, 0, actor)).thenThrow(new OrderNotFoundException());

        envelope(perform(post(APPROVE).contentType("application/json").content("{\"version\":3}")), 409,
                "STALE_UPDATE");
        JsonNode stale = envelope(perform(post(REJECT).contentType("application/json")
                .content("{\"version\":3,\"reason\":\"Synthetic reason\"}")), 409, "STALE_UPDATE");
        assertThat(stale.toString()).doesNotContain("Synthetic reason").doesNotContain(ID.toString());
        envelope(perform(post("/api/staff/orders/" + absent + "/approve").contentType("application/json")
                .content("{\"version\":0}")), 404, "NOT_FOUND");
        envelope(perform(post("/api/staff/orders/NOT-A-UUID/reject").contentType("application/json")
                .content("{\"version\":0,\"reason\":\"x\"}")), 404, "NOT_FOUND");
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

    // U-B5
    @Test
    void aRefusedConfirmIsStaleUpdate() throws Exception {
        when(orders.confirm(ID, 3, actor)).thenThrow(new StaleUpdateException());
        JsonNode stale = envelope(perform(post(CONFIRM).contentType("application/json").content("{\"version\":3}")),
                409, "STALE_UPDATE");
        assertThat(stale.get("message").asString()).doesNotContain(ID.toString());
    }

    // Ticket 41 U-B6
    @Test
    void retryReturnedAndFailedAnswerTheDetail() throws Exception {
        UUID person = UUID.fromString("0b6f6c55-2c1e-4d4e-9b1a-6d0f3c2e1a77");
        when(orders.retry(ID, 9, person, actor)).thenReturn(detail("OUT_FOR_DELIVERY", 10));
        when(orders.returned(ID, 9, actor)).thenReturn(detail("RETURNED", 10));
        when(orders.recordFailed(ID, 8, "Assignee left; parcel recovered.", actor))
                .thenReturn(detail("FAILED_DELIVERY", 9));

        assertThat(ok(perform(post(DETAIL + "/retry").contentType("application/json")
                .content("{\"version\":9,\"deliveryPersonId\":\"" + person + "\"}"))).get("status").asString())
                .isEqualTo("OUT_FOR_DELIVERY");
        assertThat(ok(perform(post(DETAIL + "/returned").contentType("application/json")
                .content("{\"version\":9}"))).get("status").asString()).isEqualTo("RETURNED");
        assertThat(ok(perform(post(DETAIL + "/failed").contentType("application/json")
                .content("{\"version\":8,\"note\":\"  Assignee left; parcel recovered.\\n\"}"))).get("status")
                .asString()).isEqualTo("FAILED_DELIVERY");
        verify(orders).retry(ID, 9, person, actor);
        verify(orders).returned(ID, 9, actor);
        verify(orders).recordFailed(ID, 8, "Assignee left; parcel recovered.", actor);
        verifyNoMoreInteractions(orders);
    }

    // Ticket 41 U-B6
    @Test
    void badOutcomeBodiesAreInvalidBeforeTheServiceAndRefusalsAreStaleOrNotFound() throws Exception {
        for (String[] bad : new String[][] {{"/retry", "{\"version\":9}"},
                {"/retry", "{\"version\":9,\"deliveryPersonId\":\"x\"}"},
                {"/returned", "{\"version\":9,\"note\":\"x\"}"}, {"/returned", "{}"}, {"/failed", "{\"version\":8}"},
                {"/failed", "{\"version\":8,\"note\":\"  \"}"},
                {"/failed", "{\"version\":8,\"note\":\"" + "n".repeat(501) + "\"}"},
                {"/failed", "{\"version\":8,\"note\":\"x\",\"reason\":\"y\"}"}}) {
            JsonNode refused = envelope(perform(post(DETAIL + bad[0]).contentType("application/json").content(bad[1])),
                    400, "INVALID_REQUEST");
            assertThat(refused.toString()).as(bad[0]).doesNotContain("nnnn");
        }
        envelope(perform(post(DETAIL + "/returned").contentType("text/plain").content("{\"version\":9}")), 415,
                "INVALID_REQUEST");
        verifyNoInteractions(orders);

        when(orders.recordFailed(ID, 8, "Secret note", actor)).thenThrow(new StaleUpdateException());
        when(orders.returned(ID, 9, actor)).thenThrow(new OrderNotFoundException());
        JsonNode stale = envelope(perform(post(DETAIL + "/failed").contentType("application/json")
                .content("{\"version\":8,\"note\":\"Secret note\"}")), 409, "STALE_UPDATE");
        assertThat(stale.toString()).doesNotContain("Secret note");
        envelope(perform(post(DETAIL + "/returned").contentType("application/json").content("{\"version\":9}")), 404,
                "NOT_FOUND");
        envelope(perform(post("/api/staff/orders/NOT-A-UUID/retry").contentType("application/json")
                .content("{\"version\":9,\"deliveryPersonId\":\"" + ID + "\"}")), 404, "NOT_FOUND");
    }

    // Ticket 39 U-B8 (D1, D2)
    @Test
    void theReviseCommandAnswersTheDetailAndPassesTheParsedBodyAndTheActor() throws Exception {
        var request = new StaffOrderRequests.Revise(4, List.of(new RevisionRules.Change(1, 0),
                new RevisionRules.Change(2, 1)), "Agreed by phone");
        when(orders.revise(ID, request, actor)).thenReturn(detail("PLACED", 5));
        var response = perform(post(DETAIL + "/revise").contentType("application/json")
                .content("{\"version\":4,\"changes\":[{\"line\":1,\"quantity\":0},{\"line\":2,\"quantity\":1}],"
                        + "\"note\":\"  Agreed by phone \"}"));
        assertThat(response.getStatus()).isEqualTo(200);
        assertThat(response.getHeader("Cache-Control")).isEqualTo("no-store");
        assertThat(json(response, 200).get("version").asLong()).isEqualTo(5);
        verify(orders).revise(ID, request, actor);
        verifyNoMoreInteractions(orders);
    }

    // Ticket 39 U-B8 (D2, D3): bad bodies stop before the service; refusals are 409 and 404 without echoing the note
    @Test
    void badReviseBodiesAreInvalidBeforeTheServiceAndRefusalsAreStaleOrNotFound() throws Exception {
        for (String bad : new String[] {"{}", "{\"version\":0}", "{\"version\":0,\"changes\":[],\"note\":\"n\"}",
                "{\"version\":0,\"changes\":[{\"line\":1,\"quantity\":0}],\"note\":\" \"}",
                "{\"version\":0,\"changes\":[{\"line\":1,\"quantity\":99}],\"note\":\"n\"}",
                "{\"version\":0,\"changes\":[{\"line\":1,\"quantity\":0}],\"note\":\"n\",\"total\":\"1\"}",
                "[]", "null"}) {
            envelope(perform(post(DETAIL + "/revise").contentType("application/json").content(bad)), 400,
                    "INVALID_REQUEST");
        }
        envelope(perform(post(DETAIL + "/revise").contentType("text/plain").content("{}")), 415, "INVALID_REQUEST");
        verifyNoInteractions(orders);

        String body = "{\"version\":4,\"changes\":[{\"line\":1,\"quantity\":0}],\"note\":\"Secret agreement\"}";
        var request = new StaffOrderRequests.Revise(4, List.of(new RevisionRules.Change(1, 0)), "Secret agreement");
        when(orders.revise(ID, request, actor)).thenThrow(new StaleUpdateException());
        JsonNode stale = envelope(perform(post(DETAIL + "/revise").contentType("application/json").content(body)), 409,
                "STALE_UPDATE");
        assertThat(stale.toString()).doesNotContain("Secret agreement");
        org.mockito.Mockito.doThrow(new OrderNotFoundException()).when(orders).revise(ID, request, actor);
        JsonNode missing = envelope(perform(post(DETAIL + "/revise").contentType("application/json").content(body)),
                404, "NOT_FOUND");
        assertThat(withoutRequestId(missing)).doesNotContain("Secret agreement");
        org.mockito.Mockito.doThrow(new InvalidRequestException()).when(orders).revise(ID, request, actor);
        envelope(perform(post(DETAIL + "/revise").contentType("application/json").content(body)), 400,
                "INVALID_REQUEST");
        envelope(perform(post("/api/staff/orders/NOT-A-UUID/revise").contentType("application/json").content(body)),
                404, "NOT_FOUND");
    }

    // Ticket 43 U-B6 (D3, D19, D10): both commands answer the detail with the request, parse the body, pass the actor.
    @Test
    void theCancellationRequestAndNoteCommandsAnswerTheDetailWithTheRequest() throws Exception {
        var request = new StaffOrderRequests.RequestCancellation(8, CancellationRules.Reason.CUSTOMER_REQUEST,
                "Customer called 10:05");
        var note = new StaffOrderRequests.CoordinationNote(9, "Called dp.rafiq");
        var open = StaffOrderViews.CancellationRequest.of("CUSTOMER_REQUEST", "Customer called 10:05",
                Instant.parse("2026-12-08T05:10:02.000001Z"), "moderator.m", "OUT_FOR_DELIVERY");
        when(orders.recordCancellationRequest(ID, request, actor))
                .thenReturn(detailWithRequest("OUT_FOR_DELIVERY", 9, open));
        when(orders.addCoordinationNote(ID, note, actor)).thenReturn(detailWithRequest("OUT_FOR_DELIVERY", 10,
                open.withNotes(List.of(StaffOrderViews.CoordinationNoteEntry.of("Called dp.rafiq",
                        Instant.parse("2026-12-08T05:11:02.000001Z"), "moderator.m")))));

        JsonNode requested = ok(perform(post(DETAIL + "/cancellation-request").contentType("application/json")
                .content("{\"version\":8,\"reason\":\"CUSTOMER_REQUEST\",\"note\":\"  Customer called 10:05 \"}")));
        assertThat(requested.get("status").asString()).isEqualTo("OUT_FOR_DELIVERY");
        assertThat(requested.get("version").asLong()).isEqualTo(9);
        assertThat(requested.get("cancellationRequest").propertyNames()).containsExactly("reason", "note", "at",
                "actor", "outcome", "notes");
        assertThat(requested.get("cancellationRequest").get("outcome").isNull()).isTrue();
        JsonNode noted = ok(perform(post(DETAIL + "/cancellation-request/notes").contentType("application/json")
                .content("{\"version\":9,\"note\":\" Called dp.rafiq \"}")));
        assertThat(noted.get("cancellationRequest").get("notes").get(0).get("note").asString())
                .isEqualTo("Called dp.rafiq");
        verify(orders).recordCancellationRequest(ID, request, actor);
        verify(orders).addCoordinationNote(ID, note, actor);
        verifyNoMoreInteractions(orders);
    }

    // Ticket 43 U-B6 (D3, D16): bad bodies stop before the service; refusals are 409 and 404 without echoing a note.
    @Test
    void badCancellationRequestBodiesAreInvalidBeforeTheServiceAndRefusalsAreBounded() throws Exception {
        for (String[] bad : new String[][] {{"/cancellation-request", "{}"},
                {"/cancellation-request", "{\"version\":0,\"note\":\"n\"}"},
                {"/cancellation-request", "{\"version\":0,\"reason\":\"STORE_CAUSED\"}"},
                {"/cancellation-request", "{\"version\":0,\"reason\":\"store_caused\",\"note\":\"n\"}"},
                {"/cancellation-request", "{\"version\":0,\"reason\":\"STORE_CAUSED\",\"note\":\"n\",\"status\":\"X\"}"},
                {"/cancellation-request", "{\"version\":0,\"reason\":\"STORE_CAUSED\",\"note\":\" \"}"},
                {"/cancellation-request", "[]"}, {"/cancellation-request", "null"},
                {"/cancellation-request/notes", "{}"}, {"/cancellation-request/notes", "{\"version\":0}"},
                {"/cancellation-request/notes", "{\"version\":0,\"note\":\"" + "n".repeat(501) + "\"}"},
                {"/cancellation-request/notes", "{\"version\":0,\"note\":\"n\",\"reason\":\"STORE_CAUSED\"}"},
                {"/cancellation-request/notes", "[]"}}) {
            JsonNode refused = envelope(perform(post(DETAIL + bad[0]).contentType("application/json").content(bad[1])),
                    400, "INVALID_REQUEST");
            assertThat(refused.toString()).as(bad[0] + bad[1]).doesNotContain("nnnn");
        }
        for (String path : new String[] {"/cancellation-request", "/cancellation-request/notes"}) {
            envelope(perform(post(DETAIL + path).contentType("text/plain").content("{}")), 415, "INVALID_REQUEST");
        }
        verifyNoInteractions(orders);

        var request = new StaffOrderRequests.RequestCancellation(8, CancellationRules.Reason.STORE_CAUSED,
                "Secret request note");
        var note = new StaffOrderRequests.CoordinationNote(9, "Secret coordination note");
        when(orders.recordCancellationRequest(ID, request, actor)).thenThrow(new StaleUpdateException());
        when(orders.addCoordinationNote(ID, note, actor)).thenThrow(new OrderNotFoundException());
        JsonNode stale = envelope(perform(post(DETAIL + "/cancellation-request").contentType("application/json")
                .content("{\"version\":8,\"reason\":\"STORE_CAUSED\",\"note\":\"Secret request note\"}")), 409,
                "STALE_UPDATE");
        assertThat(stale.toString()).doesNotContain("Secret");
        JsonNode missing = envelope(perform(post(DETAIL + "/cancellation-request/notes")
                .contentType("application/json").content("{\"version\":9,\"note\":\"Secret coordination note\"}")),
                404, "NOT_FOUND");
        assertThat(withoutRequestId(missing)).doesNotContain("Secret");
        for (String path : new String[] {"/cancellation-request", "/cancellation-request/notes"}) {
            envelope(perform(post("/api/staff/orders/NOT-A-UUID" + path).contentType("application/json")
                    .content("{\"version\":0,\"reason\":\"STORE_CAUSED\",\"note\":\"n\"}")), 404, "NOT_FOUND");
        }
    }

    // Ticket 42 U-B5
    @Test
    void theCashToRecordQueueAndTheCollectionCommandsAnswerTheDetail() throws Exception {
        var collected = StaffOrderViews.CollectionEntry.of(new BigDecimal("316.00"),
                Instant.parse("2026-12-08T05:00:00Z"), Instant.parse("2026-12-08T05:01:00.5Z"), "moderator.m",
                null, null, null, null);
        when(orders.queue(null, false, true, false, null, 2)).thenReturn(new StaffOrderViews.QueuePage(List.of(), 2, 20, 41));
        when(orders.recordCollection(ID, 12, new BigDecimal("316.00"), Instant.parse("2026-12-08T05:00:00Z"), null,
                actor)).thenReturn(detail("DELIVERED", 13, List.of(), List.of(collected)));
        when(orders.voidCollection(ID, 13, "Typed the wrong amount.", actor))
                .thenReturn(detail("DELIVERED", 14, List.of(), List.of()));

        assertThat(ok(perform(get("/api/staff/orders").param("collection", "DUE").param("page", "2"))).toString())
                .isEqualTo("{\"items\":[],\"page\":2,\"size\":20,\"totalItems\":41}");
        var recorded = ok(perform(post(DETAIL + "/collection").contentType("application/json")
                .content("{\"version\":12,\"amount\":\"316\",\"collectedAt\":\"2026-12-08T05:00:00Z\","
                        + "\"note\":null}")));
        assertThat(recorded.get("version").asLong()).isEqualTo(13);
        assertThat(recorded.get("payment").toString()).isEqualTo("{\"method\":\"COD\",\"state\":\"COLLECTED\","
                + "\"payable\":\"67.25\",\"collected\":\"316.00\",\"excess\":\"248.75\",\"collections\":["
                + "{\"amount\":\"316.00\",\"collectedAt\":\"2026-12-08T05:00:00Z\","
                + "\"recordedAt\":\"2026-12-08T05:01:00.500Z\",\"actor\":\"moderator.m\",\"note\":null,"
                + "\"voidedAt\":null,\"voidedBy\":null,\"voidReason\":null}],\"refunded\":\"0.00\","
                + "\"openRefund\":\"0.00\",\"refundable\":\"316.00\",\"minApproval\":null,\"ownOrder\":false,"
                + "\"refunds\":[]}");
        var voided = ok(perform(post(DETAIL + "/collection/void").contentType("application/json")
                .content("{\"version\":13,\"reason\":\"  Typed the wrong amount. \"}")));
        assertThat(voided.get("payment").get("state").asString()).isEqualTo("NOT_COLLECTED");
        verify(orders).queue(null, false, true, false, null, 2);
        verify(orders).recordCollection(ID, 12, new BigDecimal("316.00"), Instant.parse("2026-12-08T05:00:00Z"), null,
                actor);
        verify(orders).voidCollection(ID, 13, "Typed the wrong amount.", actor);
        verifyNoMoreInteractions(orders);
    }

    // Ticket 42 U-B5
    @Test
    void badCollectionQueriesAndBodiesAreInvalidBeforeTheServiceAndRefusalsAreStaleOrNotFound() throws Exception {
        envelope(perform(get("/api/staff/orders").param("collection", "PAID")), 400, "INVALID_REQUEST");
        envelope(perform(get("/api/staff/orders").param("collection", "DUE").param("status", "PLACED")), 400,
                "INVALID_REQUEST");
        String time = "\"collectedAt\":\"2026-12-08T05:00:00Z\"";
        for (String[] bad : new String[][] {{"/collection", "{\"version\":12,\"amount\":\"0\"," + time
                + ",\"note\":null}"}, {"/collection", "{\"version\":12,\"amount\":\"9876.543\"," + time
                + ",\"note\":null}"}, {"/collection", "{\"version\":12,\"amount\":316," + time + ",\"note\":null}"},
                {"/collection", "{\"version\":12,\"amount\":\"316\",\"collectedAt\":\"2026-12-08 05:00\","
                        + "\"note\":null}"},
                {"/collection", "{\"version\":12,\"amount\":\"316\"," + time + "}"},
                {"/collection", "{\"version\":12,\"amount\":\"316\"," + time + ",\"note\":\""
                        + "n".repeat(501) + "\"}"},
                {"/collection/void", "{\"version\":13}"}, {"/collection/void", "{\"version\":13,\"reason\":\" \"}"},
                {"/collection/void", "{\"version\":13,\"reason\":\"" + "n".repeat(501) + "\"}"}}) {
            JsonNode refused = envelope(perform(post(DETAIL + bad[0]).contentType("application/json").content(bad[1])),
                    400, "INVALID_REQUEST");
            assertThat(withoutRequestId(refused)).as(bad[1]).doesNotContain("nnnn", "9876", "316");
        }
        envelope(perform(post(DETAIL + "/collection").contentType("text/plain").content("{}")), 415,
                "INVALID_REQUEST");
        verifyNoInteractions(orders);

        when(orders.voidCollection(ID, 13, "Secret reason", actor)).thenThrow(new StaleUpdateException());
        when(orders.recordCollection(ID, 12, new BigDecimal("316.00"), Instant.parse("2026-12-08T05:00:00Z"),
                "Secret note", actor)).thenThrow(new OrderNotFoundException());
        JsonNode stale = envelope(perform(post(DETAIL + "/collection/void").contentType("application/json")
                .content("{\"version\":13,\"reason\":\"Secret reason\"}")), 409, "STALE_UPDATE");
        assertThat(stale.toString()).doesNotContain("Secret reason");
        JsonNode missing = envelope(perform(post(DETAIL + "/collection").contentType("application/json")
                .content("{\"version\":12,\"amount\":\"316\"," + time + ",\"note\":\"Secret note\"}")), 404,
                "NOT_FOUND");
        assertThat(withoutRequestId(missing)).doesNotContain("Secret note", "316");
        envelope(perform(post("/api/staff/orders/NOT-A-UUID/collection/void").contentType("application/json")
                .content("{\"version\":13,\"reason\":\"x\"}")), 404, "NOT_FOUND");
    }

    // Ticket 35 U-B6 (A1, A3, A5)
    @Test
    void theRefundsQueueAndTheRefundReviewAnswerTheDetail() throws Exception {
        when(orders.queue(null, false, false, false, "PENDING", 1)).thenReturn(new StaffOrderViews.QueuePage(List.of(), 1, 20,
                21));
        var approve = new StaffOrderRequests.Review(14, StaffOrderRequests.Outcome.APPROVE, new BigDecimal("200.00"),
                "Cash counted.");
        var reject = new StaffOrderRequests.Review(15, StaffOrderRequests.Outcome.REJECT, null, "Not eligible");
        when(orders.reviewRefund(ID, approve, actor)).thenReturn(detail("DELIVERED", 15));
        when(orders.reviewRefund(ID, reject, actor)).thenReturn(detail("DELIVERED", 16));

        assertThat(ok(perform(get("/api/staff/orders").param("refund", "PENDING").param("page", "1"))).toString())
                .isEqualTo("{\"items\":[],\"page\":1,\"size\":20,\"totalItems\":21}");
        assertThat(ok(perform(post(REFUND_REVIEW).contentType("application/json").content("{\"version\":14,"
                + "\"outcome\":\"APPROVE\",\"amount\":\"200\",\"reason\":\" Cash counted. \"}"))).get("version")
                .asLong()).isEqualTo(15);
        assertThat(ok(perform(post(REFUND_REVIEW).contentType("application/json").content("{\"version\":15,"
                + "\"outcome\":\"REJECT\",\"reason\":\"Not eligible\"}"))).get("version").asLong()).isEqualTo(16);
        verify(orders).queue(null, false, false, false, "PENDING", 1);
        verify(orders).reviewRefund(ID, approve, actor);
        verify(orders).reviewRefund(ID, reject, actor);
        verifyNoMoreInteractions(orders);
    }

    // Ticket 35 U-B6 (A4, D7, OD13)
    @Test
    void refundReviewRefusalsAreBoundedAndTheOwnOrderRefusalIsTheWrongRoleBody() throws Exception {
        envelope(perform(get("/api/staff/orders").param("refund", "COMPLETED")), 400, "INVALID_REQUEST");
        envelope(perform(get("/api/staff/orders").param("refund", "APPROVED").param("status", "DELIVERED")), 400,
                "INVALID_REQUEST");
        envelope(perform(get("/api/staff/orders").param("refund", "PENDING").param("status", "DELIVERED")), 400,
                "INVALID_REQUEST");
        for (String bad : new String[] {"{\"version\":1,\"outcome\":\"APPROVE\",\"reason\":\"x\"}",
                "{\"version\":1,\"outcome\":\"REJECT\",\"amount\":\"9876.00\",\"reason\":\"x\"}",
                "{\"version\":1,\"outcome\":\"REJECT\",\"reason\":\"" + "n".repeat(501) + "\"}"}) {
            JsonNode refused = envelope(perform(post(REFUND_REVIEW).contentType("application/json").content(bad)), 400,
                    "INVALID_REQUEST");
            assertThat(withoutRequestId(refused)).as(bad).doesNotContain("nnnn", "9876");
        }
        envelope(perform(post(REFUND_REVIEW).contentType("text/plain").content("{}")), 415, "INVALID_REQUEST");
        envelope(perform(post("/api/staff/orders/NOT-A-UUID/refund/review").contentType("application/json")
                .content("{\"version\":1,\"outcome\":\"REJECT\",\"reason\":\"x\"}")), 404, "NOT_FOUND");
        verifyNoInteractions(orders);

        var own = new StaffOrderRequests.Review(1, StaffOrderRequests.Outcome.REJECT, null, "Secret reason");
        var stale = new StaffOrderRequests.Review(2, StaffOrderRequests.Outcome.REJECT, null, "Secret reason");
        var bounds = new StaffOrderRequests.Review(3, StaffOrderRequests.Outcome.APPROVE, new BigDecimal("0.01"),
                "Secret reason");
        when(orders.reviewRefund(ID, own, actor)).thenThrow(new OwnOrderRefundReviewException());
        when(orders.reviewRefund(ID, stale, actor)).thenThrow(new StaleUpdateException());
        when(orders.reviewRefund(ID, bounds, actor)).thenThrow(new bd.mediwish.auth.InvalidRequestException());
        when(orders.detail(ID, actor)).thenThrow(new bd.mediwish.catalog.CatalogAccessDeniedException());
        JsonNode ownBody = envelope(perform(post(REFUND_REVIEW).contentType("application/json")
                .content("{\"version\":1,\"outcome\":\"REJECT\",\"reason\":\"Secret reason\"}")), 403,
                "ACCESS_DENIED");
        JsonNode wrongRole = envelope(perform(get(DETAIL)), 403, "ACCESS_DENIED");
        assertThat(withoutRequestId(ownBody)).isEqualTo(withoutRequestId(wrongRole)).doesNotContain("Secret");
        assertThat(envelope(perform(post(REFUND_REVIEW).contentType("application/json")
                .content("{\"version\":2,\"outcome\":\"REJECT\",\"reason\":\"Secret reason\"}")), 409,
                "STALE_UPDATE").toString()).doesNotContain("Secret");
        assertThat(envelope(perform(post(REFUND_REVIEW).contentType("application/json")
                .content("{\"version\":3,\"outcome\":\"APPROVE\",\"amount\":\"0.01\",\"reason\":\"Secret reason\"}")),
                400, "INVALID_REQUEST").toString()).doesNotContain("Secret", "0.01");
    }

    // Ticket 36 U-B6 (A2, A3): the Refunds-to-send filter and the record route answer the refreshed detail
    @Test
    void theRefundsToSendQueueAndTheRecordRouteAnswerTheDetail() throws Exception {
        when(orders.queue(null, false, false, false, "APPROVED", 1))
                .thenReturn(new StaffOrderViews.QueuePage(List.of(), 1, 20, 4));
        var record = new StaffOrderRequests.RefundRecordBody(21, new BigDecimal("200.00"),
                java.time.LocalDate.of(2026, 12, 13), "Cash receipt 0142", null);
        when(orders.recordRefund(ID, record, actor)).thenReturn(detail("DELIVERED", 22));

        assertThat(ok(perform(get("/api/staff/orders").param("refund", "APPROVED").param("page", "1"))).toString())
                .isEqualTo("{\"items\":[],\"page\":1,\"size\":20,\"totalItems\":4}");
        assertThat(ok(perform(post(REFUND_RECORD).contentType("application/json").content("{\"version\":21,"
                + "\"amount\":\"200\",\"refundedOn\":\"2026-12-13\",\"reference\":\" Cash receipt 0142 \","
                + "\"note\":null}"))).get("version").asLong()).isEqualTo(22);
        verify(orders).queue(null, false, false, false, "APPROVED", 1);
        verify(orders).recordRefund(ID, record, actor);
        verifyNoMoreInteractions(orders);
    }

    // Ticket 36 U-B6 (A2, A6): a bad body is refused before the service; each refusal is bounded and echoes nothing
    @Test
    void recordRefusalsAreBoundedAndTheOwnOrderRefusalIsTheWrongRoleBody() throws Exception {
        for (String bad : new String[] {"{}", "[]",
                "{\"version\":1,\"amount\":\"9876.00\",\"refundedOn\":\"2026-12-13\",\"note\":null}",
                "{\"version\":1,\"amount\":\"9876.00\",\"refundedOn\":\"2026-02-30\",\"reference\":\"Secret ref\","
                        + "\"note\":null}",
                "{\"version\":1,\"amount\":\"9876.00\",\"refundedOn\":\"2026-12-13\",\"reference\":\"Secret ref\","
                        + "\"note\":null,\"extra\":1}"}) {
            JsonNode refused = envelope(perform(post(REFUND_RECORD).contentType("application/json").content(bad)), 400,
                    "INVALID_REQUEST");
            assertThat(withoutRequestId(refused)).as(bad).doesNotContain("9876", "Secret");
        }
        envelope(perform(post(REFUND_RECORD).contentType("text/plain").content("{}")), 415, "INVALID_REQUEST");
        envelope(perform(post("/api/staff/orders/NOT-A-UUID/refund/record").contentType("application/json")
                .content("{\"version\":1,\"amount\":\"1.00\",\"refundedOn\":\"2026-12-13\",\"reference\":\"r\","
                        + "\"note\":null}")), 404, "NOT_FOUND");
        verifyNoInteractions(orders);

        String ownJson = "{\"version\":1,\"amount\":\"1.00\",\"refundedOn\":\"2026-12-13\",\"reference\":\"Secret ref\","
                + "\"note\":null}";
        String staleJson = ownJson.replace("\"version\":1", "\"version\":2");
        String boundsJson = ownJson.replace("\"version\":1", "\"version\":3");
        var date = java.time.LocalDate.of(2026, 12, 13);
        when(orders.recordRefund(ID, new StaffOrderRequests.RefundRecordBody(1, new BigDecimal("1.00"), date,
                "Secret ref", null), actor)).thenThrow(new OwnOrderRefundReviewException());
        when(orders.recordRefund(ID, new StaffOrderRequests.RefundRecordBody(2, new BigDecimal("1.00"), date,
                "Secret ref", null), actor)).thenThrow(new StaleUpdateException());
        when(orders.recordRefund(ID, new StaffOrderRequests.RefundRecordBody(3, new BigDecimal("1.00"), date,
                "Secret ref", null), actor)).thenThrow(new bd.mediwish.auth.InvalidRequestException());
        when(orders.detail(ID, actor)).thenThrow(new bd.mediwish.catalog.CatalogAccessDeniedException());
        JsonNode ownBody = envelope(perform(post(REFUND_RECORD).contentType("application/json").content(ownJson)), 403,
                "ACCESS_DENIED");
        JsonNode wrongRole = envelope(perform(get(DETAIL)), 403, "ACCESS_DENIED");
        assertThat(withoutRequestId(ownBody)).isEqualTo(withoutRequestId(wrongRole)).doesNotContain("Secret");
        assertThat(envelope(perform(post(REFUND_RECORD).contentType("application/json").content(staleJson)), 409,
                "STALE_UPDATE").toString()).doesNotContain("Secret");
        assertThat(envelope(perform(post(REFUND_RECORD).contentType("application/json").content(boundsJson)), 400,
                "INVALID_REQUEST").toString()).doesNotContain("Secret", "1.00");
    }

    private static StaffOrderViews.OrderDetail detail(String status, long version) {
        return detail(status, version, List.of());
    }

    private static StaffOrderViews.OrderDetail detail(String status, long version,
                                                      List<StaffOrderViews.ReviewEntry> reviews) {
        return detail(status, version, reviews, List.of());
    }

    private static StaffOrderViews.OrderDetail detail(String status, long version,
                                                      List<StaffOrderViews.ReviewEntry> reviews,
                                                      List<StaffOrderViews.CollectionEntry> collections) {
        var header = new StaffOrderViews.Header(ID, "MW-7K3Q-92XD", version, true, status, "COD",
                Instant.parse("2026-12-08T04:42:10.123456Z"),
                OrderHistoryViews.Summary.of(new BigDecimal("50.00"), BigDecimal.ZERO, new BigDecimal("17.25"),
                        new BigDecimal("67.25"), new BigDecimal("67.25")),
                new OrderHistoryViews.Delivery("Rahim Uddin", "01711111111", "House 4, Road 2", "Dhaka"), 1, 1, 1,
                null, null, null);
        return StaffOrderViews.detail(header, List.of(StaffOrderViews.OrderLine.of(1, "Napa Extra 500 mg",
                "Paracetamol + Caffeine", "Strip of 10 tablets", 2, 2, new BigDecimal("25.00"),
                new BigDecimal("50.00"), new BigDecimal("50.00"), true)), List.of(), reviews, List.of(), collections,
                List.of(), List.of(), () -> false, null);
    }

    private static StaffOrderViews.OrderDetail detailWithRequest(String status, long version,
                                                                 StaffOrderViews.CancellationRequest request) {
        var header = new StaffOrderViews.Header(ID, "MW-7K3Q-92XD", version, true, status, "COD",
                Instant.parse("2026-12-08T04:42:10.123456Z"),
                OrderHistoryViews.Summary.of(new BigDecimal("50.00"), BigDecimal.ZERO, new BigDecimal("17.25"),
                        new BigDecimal("67.25"), new BigDecimal("67.25")),
                new OrderHistoryViews.Delivery("Rahim Uddin", "01711111111", "House 4, Road 2", "Dhaka"), 1, 1, 1,
                null, null, request);
        return StaffOrderViews.detail(header, List.of(), List.of(), List.of(), List.of(), List.of(), List.of(),
                List.of(), () -> false, null);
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
