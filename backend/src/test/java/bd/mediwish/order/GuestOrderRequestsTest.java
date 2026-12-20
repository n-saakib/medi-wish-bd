package bd.mediwish.order;

import bd.mediwish.auth.InvalidRequestException;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

import java.nio.charset.StandardCharsets;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Ticket 30 U-B1: the strict lookup body and the D7 normalization of both values. Ticket 38 U-B2: the cancel body. */
class GuestOrderRequestsTest {
    private static final JsonMapper JSON = JsonMapper.builder().build();

    // U-B1
    @Test
    void theExactKeysWithDisplayFormsNormalizeToTheStoredForms() {
        for (String[] typed : new String[][] {
                {"MW-7K3Q-92XD", "H4F7-PQ2M-X9QZ"},
                {" mw-7k3q-92xd ", "h4f7pq2mx9qz"},
                {"\tMW-7K3Q-92XD\n", " H4F7-pq2m-X9QZ "}}) {
            var lookup = parse(body(typed[0], typed[1]));
            assertThat(lookup.trackingNumber()).isEqualTo("MW-7K3Q-92XD");
            assertThat(lookup.password()).isEqualTo("H4F7PQ2MX9QZ");
        }
    }

    @Test
    void aBodyThatIsNotExactlyTheTwoTextKeysIsRefused() {
        String valid = body("MW-7K3Q-92XD", "H4F7-PQ2M-X9QZ");
        for (String bad : new String[] {"", " ", "{", "null", "[]", "\"MW-7K3Q-92XD\"", "{}",
                "[" + valid + "]",
                "{\"trackingNumber\":\"MW-7K3Q-92XD\"}",
                "{\"password\":\"H4F7-PQ2M-X9QZ\"}",
                valid.replace("}", ",\"placementId\":\"6f1c2d1e-5b8a-4c51-9a55-0d3e7f2c9b10\"}"),
                valid.replace("}", ",\"extra\":\"x\"}"),
                "{\"trackingNumber\":1,\"password\":\"H4F7-PQ2M-X9QZ\"}",
                "{\"trackingNumber\":null,\"password\":\"H4F7-PQ2M-X9QZ\"}",
                "{\"trackingNumber\":[\"MW-7K3Q-92XD\"],\"password\":\"H4F7-PQ2M-X9QZ\"}",
                "{\"trackingNumber\":\"MW-7K3Q-92XD\",\"password\":123456789012}",
                "{\"trackingNumber\":\"MW-7K3Q-92XD\",\"password\":null}",
                "{\"trackingNumber\":\"MW-7K3Q-92XD\",\"password\":{}}"}) {
            assertRefused(bad);
        }
        assertThatThrownBy(() -> GuestOrderRequests.parse(null, JSON)).isInstanceOf(InvalidRequestException.class);
    }

    @Test
    void badTrackingNumberShapesAreRefused() {
        for (String tracking : new String[] {"", "MW-7K3Q-92X", "MW-7K3Q-92XDA", "MW7K3Q92XD", "MW-7K3Q92XD",
                "XX-7K3Q-92XD", "MW-7K3I-92XD", "MW-7K3L-92XD", "MW-7K3O-92XD", "MW-7K3U-92XD", "MW-7K3Q -92XD",
                "MW-7K3Q-92XD-", "mw-7k3q-92x\u017f", "MW-7K3Q-92XD\u00a0", "\uff2dW-7K3Q-92XD"}) {
            assertRefused(body(tracking, "H4F7-PQ2M-X9QZ"));
        }
    }

    @Test
    void badPasswordShapesAreRefused() {
        for (String password : new String[] {"", "H4F7-PQ2M-X9Q", "H4F7PQ2MX9Q", "H4F7-PQ2M-X9QZA", "H4F7PQ2MX9QZA",
                "H4F7-PQ2M-X9QI", "H4F7-PQ2M-X9QL", "H4F7-PQ2M-X9QO", "H4F7-PQ2M-X9QU", "H4F7 PQ2M X9QZ",
                "H4F7_PQ2M_X9QZ", "h4f7-pq2m-x9q\u017f", "H4F7-PQ2M-X9QZ\u00a0", "\uff284F7-PQ2M-X9QZ"}) {
            assertRefused(body("MW-7K3Q-92XD", password));
        }
    }

    @Test
    void theParsedLookupShowsNeitherValue() {
        String shown = parse(body("MW-7K3Q-92XD", "H4F7-PQ2M-X9QZ")).toString();
        assertThat(shown).doesNotContain("MW-7K3Q-92XD", "7K3Q", "92XD", "H4F7", "PQ2M", "X9QZ", "H4F7PQ2MX9QZ");
    }

    private static GuestOrderRequests.Lookup parse(String body) {
        return GuestOrderRequests.parse(body.getBytes(StandardCharsets.UTF_8), JSON);
    }

    /**
     * Ticket 65 U-B8: the lookup's Tracking Number is a typed numeric-bearing field, so Bengali digits map to 0-9; the
     * guest password never maps (a Bengali digit in it is refused as any other non-ASCII character).
     */
    @Test
    void aBengaliDigitTrackingNumberNormalizesButABengaliDigitPasswordIsRefused() {
        var lookup = parse(body("MW-\u09ED" + "K\u09E9" + "Q-\u09EF\u09E8" + "XD", "H4F7-PQ2M-X9QZ"));
        assertThat(lookup.trackingNumber()).isEqualTo("MW-7K3Q-92XD");
        for (String password : new String[] {"H4F7-PQ2M-X\u09EFQZ", "H\u09EA" + "F7-PQ2M-X9QZ",
                "\u09E7\u09E8\u09E9\u09EA\u09EB\u09EC\u09ED\u09EE\u09EF\u09E6\u09E7\u09E8", "H4F7-PQ2M-X9Q\u0985"}) {
            assertRefused(body("MW-7K3Q-92XD", password));
        }
        assertRefused(body("MW-7K3Q-\u09EF\u09E8" + "X\u0985", "H4F7-PQ2M-X9QZ"));
    }

    // Ticket 38 U-B2 (D5)
    @Test
    void theCancellationBodyIsExactlyAnEmptyObject() {
        GuestOrderRequests.cancel("{}".getBytes(StandardCharsets.UTF_8), JSON);
        for (String bad : new String[] {"", "{", "not json", "{\"version\":1}", "{\"trackingNumber\":\"x\"}", "[]",
                "null"}) {
            assertThatThrownBy(() -> GuestOrderRequests.cancel(bad.getBytes(StandardCharsets.UTF_8), JSON)).as(bad)
                    .isInstanceOf(InvalidRequestException.class);
        }
        assertThatThrownBy(() -> GuestOrderRequests.cancel(null, JSON)).isInstanceOf(InvalidRequestException.class);
    }

    private static void assertRefused(String body) {
        assertThatThrownBy(() -> parse(body)).as("refused").isInstanceOf(InvalidRequestException.class);
    }

    private static String body(String trackingNumber, String password) {
        return JSON.writeValueAsString(java.util.Map.of("trackingNumber", trackingNumber, "password", password));
    }
}
