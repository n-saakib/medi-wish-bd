package bd.mediwish.notification;

import bd.mediwish.auth.CurrentUserAuthentication.CurrentUser;
import bd.mediwish.notification.CustomerMessageViews.MessageKey;
import bd.mediwish.user.UserProfile;
import bd.mediwish.user.UserRole;
import bd.mediwish.web.WebTestFixtures;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.RequestBuilder;

import java.time.Instant;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

/**
 * Ticket 52 U1: the two routes over a mocked service: exact keys (with {@code occurrence}, amended 2026-12-10 after
 * Ticket 41), redaction, {@code no-store}, 404 and 400 (a pair body without {@code occurrence} is invalid).
 */
class StaffCustomerMessagesControllerTest {
    private static final UUID ID = UUID.fromString("3f0e3c1a-6b0e-4a51-9c39-2f0b8d1f7a10");
    private static final String READ = "/api/staff/orders/" + ID + "/customer-messages";
    private static final String FOLLOW_UP = READ + "/follow-up";
    private static final Instant UPDATED = Instant.parse("2026-12-10T08:40:11.0001Z");
    private static final Instant AT = Instant.parse("2026-12-10T08:50:00Z");
    private static final String BODY = "{\"items\":[{\"event\":\"ORDER_OUT_FOR_DELIVERY\",\"channel\":\"SMS\","
            + "\"occurrence\":2,\"status\":\"FAILED\","
            + "\"reason\":\"REFUSED\",\"attempts\":1,\"updatedAt\":\"2026-12-10T08:40:11.000100Z\","
            + "\"followedUp\":{\"by\":\"moderator.rina\",\"at\":\"2026-12-10T08:50:00Z\"}},"
            + "{\"event\":\"ORDER_CONFIRMED\",\"channel\":null,\"occurrence\":1,\"status\":\"PENDING\",\"reason\":null,"
            + "\"attempts\":0,"
            + "\"updatedAt\":\"2026-12-10T08:40:11.000100Z\",\"followedUp\":null}],\"totalItems\":2}";

    private final CustomerMessageService service = mock(CustomerMessageService.class);
    private final MockMvc mvc = WebTestFixtures.catalogMvc(new StaffCustomerMessagesController(service));
    private final CustomerMessageViews.CustomerMessages messages = CustomerMessageViews.CustomerMessages.of(List.of(
            CustomerMessageViews.message("ORDER_OUT_FOR_DELIVERY", "SMS", 2, "FAILED", "REJECTED", 1, UPDATED, AT,
                    "moderator.rina"),
            CustomerMessageViews.message("ORDER_CONFIRMED", null, 1, null, null, 0, UPDATED, null, null)));

    @AfterEach
    void clear() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void theReadAnswersExactlyTheContractAndIgnoresAQueryString() throws Exception {
        when(service.messages(ID)).thenReturn(messages);
        assertThat(ok(perform(get(READ))).getContentAsString()).isEqualTo(BODY);
        assertThat(ok(perform(get(READ).param("include", "payload"))).getContentAsString()).isEqualTo(BODY);
        for (String raw : List.of("REJECTED", "PROVIDER", "dedupe", "recipient", "nextAttemptAt", "state", "outcome")) {
            assertThat(BODY).doesNotContain(raw);
        }
    }

    @Test
    void aFollowUpPassesTheParsedTriplesAndThePrincipalAndAnswersTheSameShape() throws Exception {
        UUID actor = signIn(UserRole.ADMIN);
        var triples = List.of(new MessageKey(NotificationEventType.ORDER_OUT_FOR_DELIVERY, NotificationChannel.SMS, 2),
                new MessageKey(NotificationEventType.ORDER_PLACED, NotificationChannel.SMS, 1));
        when(service.followUp(ID, triples, actor)).thenReturn(messages);
        var response = ok(perform(post(FOLLOW_UP).contentType("application/json")
                .content("{\"messages\":[{\"event\":\"ORDER_OUT_FOR_DELIVERY\",\"channel\":\"SMS\",\"occurrence\":2},"
                        + "{\"event\":\"ORDER_PLACED\",\"channel\":\"SMS\",\"occurrence\":1}]}")));
        assertThat(response.getContentAsString()).isEqualTo(BODY);
        verify(service).followUp(ID, triples, actor);
    }

    @Test
    void malformedIdsAreNotFoundAndBadBodiesInvalidWithoutAServiceCall() throws Exception {
        signIn(UserRole.MODERATOR);
        for (String id : List.of("not-a-uuid", ID.toString().toUpperCase())) {
            assertThat(perform(get("/api/staff/orders/" + id + "/customer-messages")).getStatus()).isEqualTo(404);
            assertThat(perform(post("/api/staff/orders/" + id + "/customer-messages/follow-up")
                    .contentType("application/json").content("{\"messages\":[{\"event\":\"ORDER_PLACED\","
                            + "\"channel\":\"SMS\",\"occurrence\":1}]}")).getStatus()).isEqualTo(404);
        }
        for (String body : List.of("{\"messages\":[{\"event\":\"ORDER_SHIPPED\",\"channel\":\"SMS\",\"occurrence\":1}]}",
                "{\"messages\":[{\"event\":\"ORDER_PLACED\",\"channel\":\"SMS\"}]}",
                "{\"messages\":[{\"event\":\"ORDER_PLACED\",\"channel\":\"SMS\",\"occurrence\":0}]}")) {
            var invalid = perform(post(FOLLOW_UP).contentType("application/json").content(body));
            assertThat(invalid.getStatus()).as(body).isEqualTo(400);
            assertThat(invalid.getContentAsString()).contains("INVALID_REQUEST").doesNotContain("ORDER_SHIPPED");
        }
        assertThat(perform(post(FOLLOW_UP).contentType("text/plain").content("x")).getStatus()).isEqualTo(415);
        verifyNoInteractions(service);
    }

    private UUID signIn(UserRole role) {
        UUID actor = UUID.randomUUID();
        var principal = new CurrentUser(actor, UUID.randomUUID(), new UserProfile("staff.s", "01700000000", null, role),
                Set.of(role), Set.of("ROLE_" + role));
        SecurityContextHolder.getContext()
                .setAuthentication(UsernamePasswordAuthenticationToken.authenticated(principal, null, List.of()));
        return actor;
    }

    private MockHttpServletResponse perform(RequestBuilder request) throws Exception {
        return mvc.perform(request).andReturn().getResponse();
    }

    private static MockHttpServletResponse ok(MockHttpServletResponse response) {
        assertThat(response.getStatus()).isEqualTo(200);
        assertThat(response.getHeader("Cache-Control")).isEqualTo("no-store");
        return response;
    }
}
