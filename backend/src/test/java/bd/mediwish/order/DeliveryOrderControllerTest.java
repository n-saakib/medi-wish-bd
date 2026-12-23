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
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.time.Instant;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

/**
 * Ticket 41 U-B6: the assignee's Delivered and failed-attempt routes over a mocked service: the item in the body,
 * {@code no-store}, invalid bodies refused before the service, and refusals as bounded envelopes without the note.
 */
class DeliveryOrderControllerTest {
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final UUID ID = UUID.fromString("3f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10");
    private static final String ORDER = "/api/delivery/orders/" + ID;
    private final UUID actor = UUID.randomUUID();
    private final DeliveryOrderService deliveries = mock(DeliveryOrderService.class);
    private MockMvc mvc;

    @BeforeEach
    void start() {
        var principal = new CurrentUser(actor, UUID.randomUUID(),
                new UserProfile("dp.rafiq", "01700000000", null, UserRole.DELIVERY_PERSON),
                Set.of(UserRole.DELIVERY_PERSON), Set.of("ROLE_DELIVERY_PERSON"));
        SecurityContextHolder.getContext()
                .setAuthentication(UsernamePasswordAuthenticationToken.authenticated(principal, null, List.of()));
        mvc = WebTestFixtures.catalogMvc(new DeliveryOrderController(deliveries));
    }

    @AfterEach
    void stop() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void deliveredAndFailedAnswerTheItem() throws Exception {
        var attempt = DeliveryOrderViews.Attempt.of(Instant.parse("2026-12-10T08:15:00Z"), "Gate locked.");
        when(deliveries.delivered(ID, 8, actor)).thenReturn(item("DELIVERED", 9, null));
        when(deliveries.failed(ID, 8, "Gate locked.", actor)).thenReturn(item("FAILED_DELIVERY", 9, attempt));

        JsonNode delivered = json(post(ORDER + "/delivered", "{\"version\":8}"), 200);
        assertThat(delivered.get("status").asString()).isEqualTo("DELIVERED");
        assertThat(delivered.get("previousAttempt").isNull()).isTrue();
        JsonNode failed = json(post(ORDER + "/failed", "{\"version\":8,\"note\":\" Gate locked.\\n \"}"), 200);
        assertThat(failed.get("version").asLong()).isEqualTo(9);
        assertThat(failed.get("previousAttempt").toString())
                .isEqualTo("{\"at\":\"2026-12-10T08:15:00Z\",\"note\":\"Gate locked.\"}");
        verify(deliveries).delivered(ID, 8, actor);
        verify(deliveries).failed(ID, 8, "Gate locked.", actor);
        verifyNoMoreInteractions(deliveries);
    }

    @Test
    void badBodiesAreInvalidBeforeTheServiceAndRefusalsAreBounded() throws Exception {
        for (String[] bad : new String[][] {{"/delivered", "{}"}, {"/delivered", "{\"version\":8,\"note\":\"x\"}"},
                {"/failed", "{\"version\":8}"}, {"/failed", "{\"version\":8,\"note\":\"   \"}"},
                {"/failed", "{\"version\":8,\"note\":\"" + "n".repeat(501) + "\"}"},
                {"/failed", "{\"version\":8,\"note\":\"x\",\"deliveryPersonId\":\"y\"}"}}) {
            envelope(post(ORDER + bad[0], bad[1]), 400, "INVALID_REQUEST");
        }
        verifyNoInteractions(deliveries);

        when(deliveries.failed(ID, 8, "Secret note", actor)).thenThrow(new StaleUpdateException());
        when(deliveries.delivered(ID, 8, actor)).thenThrow(new OrderNotFoundException());
        JsonNode stale = envelope(post(ORDER + "/failed", "{\"version\":8,\"note\":\"Secret note\"}"), 409,
                "STALE_UPDATE");
        assertThat(stale.toString()).doesNotContain("Secret note");
        JsonNode missing = envelope(post(ORDER + "/delivered", "{\"version\":8}"), 404, "NOT_FOUND");
        JsonNode malformed = envelope(post("/api/delivery/orders/MW-7K3Q-92XD/delivered", "{\"version\":8}"), 404,
                "NOT_FOUND");
        assertThat(missing.get("message")).isEqualTo(malformed.get("message"));
        // Only the lower-case form of an id is an id, and the service never sees the other.
        envelope(post("/api/delivery/orders/" + ID.toString().toUpperCase() + "/delivered", "{\"version\":7}"), 404,
                "NOT_FOUND");
        verify(deliveries, never()).delivered(ID, 7, actor);
    }

    private static DeliveryOrderViews.Item item(String status, long version, DeliveryOrderViews.Attempt attempt) {
        return new DeliveryOrderViews.Item(ID, "MW-7K3Q-92XD", version, status, false, "Rahim Uddin", "01711111111",
                "House 4, Road 2", "Dhaka", List.of(), "67.25", attempt, false);
    }

    private JsonNode json(RequestBuilder request, int status) throws Exception {
        MockHttpServletResponse response = mvc.perform(request).andReturn().getResponse();
        assertThat(response.getStatus()).isEqualTo(status);
        assertThat(response.getHeader("Cache-Control")).isEqualTo("no-store");
        return JSON.readTree(response.getContentAsString());
    }

    private JsonNode envelope(RequestBuilder request, int status, String code)
            throws Exception {
        JsonNode body = json(request, status);
        assertThat(Set.copyOf(body.propertyNames())).containsExactlyInAnyOrder("code", "message", "requestId");
        assertThat(body.get("code").asString()).isEqualTo(code);
        return body;
    }

    private static RequestBuilder post(String path, String body) {
        return MockMvcRequestBuilders.post(path)
                .contentType("application/json").content(body);
    }
}
