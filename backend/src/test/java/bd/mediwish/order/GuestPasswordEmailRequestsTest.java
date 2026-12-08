package bd.mediwish.order;

import bd.mediwish.auth.InvalidRequestException;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Ticket 32 U1 (plan D6): the exact three-key send command; no address key is accepted (R1). */
class GuestPasswordEmailRequestsTest {
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final String ID = "0b7d4c1e-2f3a-4b5c-8d9e-0f1a2b3c4d5e";

    @Test
    void theThreeKeysParseWithACanonicalPasswordAndARedactedTextForm() {
        var send = parse(body(ID.toUpperCase(), " mw-7k3q-92xd ", " q7nb-3xkf-8mpa "));
        assertThat(send).isEqualTo(new GuestPasswordEmailRequests.Send(UUID.fromString(ID), "MW-7K3Q-92XD",
                "Q7NB3XKF8MPA"));
        assertThat(parse(body(ID, "MW-7K3Q-92XD", "Q7NB3XKF8MPA")).password()).isEqualTo("Q7NB3XKF8MPA");
        assertThat(send.toString()).isEqualTo("Send[commandId=" + ID + "]").doesNotContain("MW-7K3Q", "Q7NB");
    }

    @Test
    void anAddressAnyOtherKeyOrABadValueIsRefused() {
        String good = body(ID, "MW-7K3Q-92XD", "Q7NB-3XKF-8MPA");
        for (String extra : List.of("email", "to", "recipient", "placementId")) {
            invalid(good.replace("}", ",\"" + extra + "\":\"guest@example.com\"}"));
        }
        for (String bad : List.of("", "{", "null", "[]", "{}", "\"text\"",
                good.replace("\"commandId\":\"" + ID + "\",", ""),
                body("not-a-uuid", "MW-7K3Q-92XD", "Q7NB-3XKF-8MPA"),
                body(ID, "MW-7K3Q-92X", "Q7NB-3XKF-8MPA"),
                body(ID, "MW-7K3Q-92XD", "Q7NB-3XKF-8MP"),
                body(ID, "MW-7K3Q-92XD", "Q7NB-3XKF-8MPI"),
                body(ID, "MW-7K3Q-92XD", "Q7NB-3XKF-8MP\u017F"),
                "{\"commandId\":5,\"trackingNumber\":\"MW-7K3Q-92XD\",\"password\":\"Q7NB-3XKF-8MPA\"}",
                "{\"commandId\":\"" + ID + "\",\"trackingNumber\":null,\"password\":\"Q7NB-3XKF-8MPA\"}")) {
            invalid(bad);
        }
        assertThatThrownBy(() -> GuestPasswordEmailRequests.parse(null, JSON))
                .isInstanceOf(InvalidRequestException.class);
    }

    static String body(String commandId, String trackingNumber, String password) {
        return "{\"commandId\":\"" + commandId + "\",\"trackingNumber\":\"" + trackingNumber + "\",\"password\":\""
                + password + "\"}";
    }

    private static GuestPasswordEmailRequests.Send parse(String body) {
        return GuestPasswordEmailRequests.parse(body.getBytes(StandardCharsets.UTF_8), JSON);
    }

    private static void invalid(String body) {
        assertThatThrownBy(() -> parse(body)).as(body).isInstanceOf(InvalidRequestException.class)
                .hasMessage(null);
    }
}
