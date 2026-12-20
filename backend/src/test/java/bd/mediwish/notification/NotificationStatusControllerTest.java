package bd.mediwish.notification;

import bd.mediwish.web.WebTestFixtures;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.TransactionStatus;
import org.springframework.transaction.support.SimpleTransactionStatus;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

/** Ticket 26 U-N19 and U-N20: the staff status route over a mocked repository (contract 3.1). */
class NotificationStatusControllerTest {
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final String ROUTE = "/api/staff/orders/notification-status";
    private static final String TRACKING = "MW-7K2D-9QXA";
    private static final Instant CREATED = Instant.parse("2026-12-07T10:00:00.010Z");
    private static final Instant UPDATED = Instant.parse("2026-12-07T10:00:05.123456Z");
    private static final Instant NEXT = Instant.parse("2026-12-07T10:00:35.123456Z");

    private final NotificationRepository repository = mock(NotificationRepository.class);
    private final List<TransactionDefinition> transactions = new ArrayList<>();
    private final MockMvc mvc = WebTestFixtures.catalogMvc(new NotificationStatusController(repository,
            new PlatformTransactionManager() {
                @Override
                public TransactionStatus getTransaction(TransactionDefinition definition) {
                    transactions.add(definition);
                    return new SimpleTransactionStatus();
                }

                @Override public void commit(TransactionStatus status) {}

                @Override public void rollback(TransactionStatus status) {}
            }));

    // U-N19
    @Test
    void malformedRequestsAreRefusedWithoutAReadAndEchoNothing() throws Exception {
        String echo = "echo-7K2D";
        for (String body : new String[] {"", "{", "[]", "null", "\"" + TRACKING + "\"", "{}",
                "{\"trackingNumber\":null}", "{\"trackingNumber\":123}", "{\"trackingNumber\":true}",
                "{\"trackingNumber\":[\"" + TRACKING + "\"]}", "{\"trackingNumber\":{}}",
                "{\"trackingNumber\":\"" + TRACKING + "\",\"" + echo + "\":1}", "{\"" + echo + "\":\"" + TRACKING + "\"}",
                "{\"trackingNumber\":\"MW-7K2D-9QXI\"}", "{\"trackingNumber\":\"MW-7K2D-9QXU\"}",
                "{\"trackingNumber\":\"MW-7K2D9QXA\"}", "{\"trackingNumber\":\"MW-7K2D-9QXA-\"}",
                "{\"trackingNumber\":\"XW-7K2D-9QXA\"}", "{\"trackingNumber\":\"" + echo + "\"}",
                "{\"trackingNumber\":\"\"}", "{\"trackingNumber\":\"MW-7K2D-9QXA\\u0000\"}"}) {
            var response = perform(body, MediaType.APPLICATION_JSON_VALUE);
            assertThat(response.getStatus()).as(body).isEqualTo(400);
            assertThat(JSON.readTree(response.getContentAsString()).get("code").asString()).isEqualTo("INVALID_REQUEST");
            assertThat(response.getContentAsString()).doesNotContain(echo, TRACKING);
        }
        assertThat(perform("{\"trackingNumber\":\"" + TRACKING + "\"}", MediaType.TEXT_PLAIN_VALUE).getStatus())
                .isEqualTo(415);
        verifyNoInteractions(repository);
    }

    @Test
    void theTrackingNumberIsTrimmedAndUpperCased() throws Exception {
        when(repository.status(TRACKING)).thenReturn(List.of(row(UUID.randomUUID(), null, null, 0, null, null, null)));

        var response = perform("{\"trackingNumber\":\"  mw-7k2d-9qxa\\t\"}", MediaType.APPLICATION_JSON_VALUE);

        assertThat(response.getStatus()).isEqualTo(200);
        verify(repository).status(TRACKING);
        assertThat(transactions).singleElement().satisfies(definition -> {
            assertThat(definition.isReadOnly()).isTrue();
            assertThat(definition.getIsolationLevel()).isEqualTo(TransactionDefinition.ISOLATION_READ_COMMITTED);
        });
    }

    @Test
    void nonAsciiIsRefusedBeforeUpperCasing() throws Exception {
        // U+017F (long s) upper-cases to 'S' and U+00DF (sharp s) to "SS"; both would reach a valid Tracking Number.
        for (String value : new String[] {"mw-7k2d-9qxſ", "MW-7K2D-9Qß", " MW-7K2D-9QXA", "MW-7K2D-9QXA "}) {
            var response = perform("{\"trackingNumber\":\"" + value + "\"}", MediaType.APPLICATION_JSON_VALUE);
            assertThat(response.getStatus()).as(value).isEqualTo(400);
            assertThat(JSON.readTree(response.getContentAsString()).get("code").asString()).isEqualTo("INVALID_REQUEST");
        }
        verifyNoInteractions(repository);
    }

    /**
     * Ticket 65 U-B8, negative site: no screen calls this staff route, so it is not a typed numeric field and keeps
     * refusing every non-ASCII character, Bengali digits included.
     */
    @Test
    void aBengaliDigitTrackingNumberIsStillRefused() throws Exception {
        // MW-7K2D-9QXA with 7, 2 and 9 written in Bengali digits.
        var response = perform("{\"trackingNumber\":\"MW-\u09EDK\u09E8D-\u09EFQXA\"}", MediaType.APPLICATION_JSON_VALUE);

        assertThat(response.getStatus()).isEqualTo(400);
        assertThat(JSON.readTree(response.getContentAsString()).get("code").asString()).isEqualTo("INVALID_REQUEST");
        verifyNoInteractions(repository);
    }

    // U-N20
    @Test
    void theBodyHasExactlyTheContractKeys() throws Exception {
        UUID processed = UUID.randomUUID();
        UUID queued = UUID.randomUUID();
        when(repository.status(TRACKING)).thenReturn(List.of(
                row(processed, "SMS", "SENT", 1, null, null, UPDATED),
                row(processed, "EMAIL", "PENDING", 2, "PROVIDER_UNAVAILABLE", NEXT, UPDATED),
                new NotificationRepository.StatusRow(queued, "ORDER_PLACED", CREATED.plusSeconds(1), null, null, 0,
                        null, null, null)));

        var response = perform("{\"trackingNumber\":\"" + TRACKING + "\"}", MediaType.APPLICATION_JSON_VALUE);

        assertThat(response.getStatus()).isEqualTo(200);
        assertThat(response.getHeader("Cache-Control")).isEqualTo("no-store");
        JsonNode body = JSON.readTree(response.getContentAsString());
        assertThat(body.propertyNames()).containsExactly("events");
        assertThat(body.get("events")).hasSize(2);
        JsonNode first = body.get("events").get(0);
        assertThat(first.propertyNames()).containsExactly("type", "state", "createdAt", "deliveries");
        assertThat(first.get("createdAt").isString()).as("an ISO-8601 string, not a numeric timestamp").isTrue();
        assertThat(first.get("type").asString()).isEqualTo("ORDER_PLACED");
        assertThat(first.get("state").asString()).isEqualTo("PROCESSED");
        assertThat(Instant.parse(first.get("createdAt").asString())).isEqualTo(CREATED);
        JsonNode sms = first.get("deliveries").get(0);
        JsonNode email = first.get("deliveries").get(1);
        assertThat(first.get("deliveries")).hasSize(2);
        for (JsonNode delivery : new JsonNode[] {sms, email}) {
            assertThat(delivery.propertyNames()).containsExactly("channel", "state", "attempts", "outcome",
                    "nextAttemptAt", "updatedAt");
            assertThat(delivery.get("updatedAt").isString()).isTrue();
            assertThat(Instant.parse(delivery.get("updatedAt").asString())).isEqualTo(UPDATED);
        }
        assertThat(sms.get("channel").asString()).isEqualTo("SMS");
        assertThat(sms.get("state").asString()).isEqualTo("SENT");
        assertThat(sms.get("attempts").intValue()).isEqualTo(1);
        assertThat(sms.get("outcome").isNull()).isTrue();
        assertThat(sms.get("nextAttemptAt").isNull()).isTrue();
        assertThat(email.get("channel").asString()).isEqualTo("EMAIL");
        assertThat(email.get("state").asString()).isEqualTo("PENDING");
        assertThat(email.get("attempts").intValue()).isEqualTo(2);
        assertThat(email.get("outcome").asString()).isEqualTo("PROVIDER_UNAVAILABLE");
        assertThat(Instant.parse(email.get("nextAttemptAt").asString())).isEqualTo(NEXT);
        JsonNode second = body.get("events").get(1);
        assertThat(second.get("state").asString()).isEqualTo("QUEUED");
        assertThat(second.get("deliveries")).isEmpty();
        assertThat(Instant.parse(second.get("createdAt").asString())).isEqualTo(CREATED.plusSeconds(1));
        assertThat(response.getContentAsString()).doesNotContain(TRACKING, processed.toString(), queued.toString());
    }

    @Test
    void anOrderWithoutEventsHasNoEventsAndAnUnknownOrderIsNotFound() throws Exception {
        when(repository.status(TRACKING)).thenReturn(List.of(new NotificationRepository.StatusRow(null, null, null,
                null, null, 0, null, null, null)));
        var empty = perform("{\"trackingNumber\":\"" + TRACKING + "\"}", MediaType.APPLICATION_JSON_VALUE);
        assertThat(empty.getStatus()).isEqualTo(200);
        assertThat(empty.getContentAsString()).isEqualTo("{\"events\":[]}");

        when(repository.status(any())).thenReturn(List.of());
        var missing = perform("{\"trackingNumber\":\"MW-0000-0000\"}", MediaType.APPLICATION_JSON_VALUE);
        assertThat(missing.getStatus()).isEqualTo(404);
        assertThat(JSON.readTree(missing.getContentAsString()).get("code").asString()).isEqualTo("NOT_FOUND");
        assertThat(missing.getContentAsString()).doesNotContain("MW-0000-0000");
    }

    private MockHttpServletResponse perform(String body, String contentType) throws Exception {
        return mvc.perform(post(ROUTE).contentType(contentType).content(body)).andReturn().getResponse();
    }

    private static NotificationRepository.StatusRow row(UUID event, String channel, String state, int attempts,
                                                        String outcome, Instant next, Instant updated) {
        return new NotificationRepository.StatusRow(event, "ORDER_PLACED", CREATED, channel, state, attempts, outcome,
                next, updated);
    }
}
