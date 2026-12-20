package bd.mediwish.order;

import bd.mediwish.auth.InvalidRequestException;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Ticket 44 U1: the strict guest-Order search body and the mobile and Tracking Number normalization (D3 to D5). */
class GuestOrderSearchRequestsTest {
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final String MOBILE = "01711000000";
    private static final String TRACKING = "MW-7K3Q-92XD";

    private static GuestOrderSearchRequests.Search parse(String json) {
        return GuestOrderSearchRequests.search(JSON.readTree(json));
    }

    private static void refused(String json) {
        assertThatThrownBy(() -> parse(json)).as(json).isInstanceOf(InvalidRequestException.class);
    }

    @Test
    void anEmptyBodyHasNoFilterAndTheFirstPage() {
        assertThat(parse("{}")).isEqualTo(new GuestOrderSearchRequests.Search(null, null, 0));
    }

    @Test
    void eachFilterAloneAndTogether() {
        assertThat(parse("{\"mobile\":\"01711000000\"}")).isEqualTo(new GuestOrderSearchRequests.Search(MOBILE, null, 0));
        assertThat(parse("{\"trackingNumber\":\"mw-7k3q-92xd\",\"page\":3}"))
                .isEqualTo(new GuestOrderSearchRequests.Search(null, TRACKING, 3));
        assertThat(parse("{\"mobile\":\"01711000000\",\"trackingNumber\":\" MW-7K3Q-92XD \"}"))
                .isEqualTo(new GuestOrderSearchRequests.Search(MOBILE, TRACKING, 0));
        assertThat(parse("{\"page\":999999999}").page()).isEqualTo(999_999_999);
    }

    @Test
    void typedMobileFormsNormalizeToTheStoredElevenDigits() {
        for (String typed : new String[] {"01711000000", "+8801711000000", "880 1711-000000", "+880 1711-000000",
                "+88 01711-000000", " 0171 1000 000 "}) {
            assertThat(GuestOrderSearchRequests.mobile(typed)).as(typed).isEqualTo(MOBILE);
        }
    }

    @Test
    void invalidMobilesAreRefused() {
        for (String typed : new String[] {"0171100000", "017110000000", "abc", "01711x00000", "+881711000000", "+01711000000",
                "0171+1000000", "01711.000000", "(01711)000000",
                // Ticket 65: only 10 or 12 Bengali digits, other scripts and Bengali letters are refused now.
                "\u09E6\u09E7\u09ED\u09E7\u09E7\u09E6\u09E6\u09E6\u09E6\u09E6",
                "\u09E6\u09E7\u09ED\u09E7\u09E7\u09E6\u09E6\u09E6\u09E6\u09E6\u09E6\u09E6",
                "\u09E6\u09E7\u09ED\u09E7\u09E7\u09E6\u09E6\u09E6\u09E6\u09E6\u0985", "\u017F1711000000",
                "\u0660\u0661\u0667\u0661\u0661\u0660\u0660\u0660\u0660\u0660\u0660",
                "+88017110000000", "8801711", ""}) {
            assertThatThrownBy(() -> GuestOrderSearchRequests.mobile(typed)).as(typed)
                    .isInstanceOf(InvalidRequestException.class);
        }
    }

    /** Ticket 65 U-B8 (inverts the old refusal; Q-D6 = keep): Bengali digits map before the non-ASCII refusal. */
    @Test
    void bengaliDigitMobilesNormalizeToTheStoredElevenDigits() {
        for (String typed : new String[] {"\u09E6\u09E7\u09ED\u09E7\u09E7\u09E6\u09E6\u09E6\u09E6\u09E6\u09E6",
                "+\u09EE\u09EE\u09E6 \u09E7\u09ED\u09E7\u09E7-\u09E6\u09E6\u09E6\u09E6\u09E6\u09E6",
                " \u09E6\u09E7\u09ED\u09E7 \u09E7\u09E6\u09E6\u09E6 \u09E6\u09E6\u09E6 "}) {
            assertThat(GuestOrderSearchRequests.mobile(typed)).as(typed).isEqualTo(MOBILE);
        }
        assertThat(parse("{\"mobile\":\"\u09E6\u09E7\u09ED\u09E7\u09E7\u09E6\u09E6\u09E6\u09E6\u09E6\u09E6\"}"))
                .isEqualTo(new GuestOrderSearchRequests.Search(MOBILE, null, 0));
    }

    @Test
    void bengaliDigitTrackingNumbersNormalizeButOtherNonAsciiIsStillRefused() {
        // MW-7K3Q-92XD with the digits written in Bengali.
        assertThat(parse("{\"trackingNumber\":\"mw-\u09ED" + "k\u09E9q-\u09EF\u09E8xd\"}"))
                .isEqualTo(new GuestOrderSearchRequests.Search(null, TRACKING, 0));
        refused("{\"trackingNumber\":\"MW-\u09EDK\u09E9Q-\u09EF\u09E8X\u017F\"}");
        refused("{\"trackingNumber\":\"MW-\u09EDK\u09E9Q-\u09EF\u09E8X\u0985\"}");
    }

    @Test
    void invalidFiltersAreRefused() {
        refused("{\"mobile\":\"" + "1".repeat(33) + "\"}");
        refused("{\"mobile\":\"\"}");
        refused("{\"mobile\":\" \"}");
        refused("{\"trackingNumber\":\" \"}");
        refused("{\"trackingNumber\":\"MW-7K3Q-92X\"}");
        for (String tracking : new String[] {"MW-IK3Q-92XD", "MW-LK3Q-92XD", "MW-OK3Q-92XD", "MW-UK3Q-92XD",
                "\u017FW-7K3Q-92XD", "7K3Q-92XD"}) {
            refused("{\"trackingNumber\":\"" + tracking + "\"}");
        }
        refused("{\"trackingNumber\":\"MW-7K3Q-92XD" + " ".repeat(30) + "\"}");
    }

    @Test
    void theLengthLimitIsThirtyTwoCharactersBeforeNormalization() {
        for (String field : new String[] {"mobile", "trackingNumber"}) {
            String value = field.equals("mobile") ? MOBILE : TRACKING;
            assertThat(parse("{\"" + field + "\":\"" + value + " ".repeat(32 - value.length()) + "\"}")).as(field)
                    .isNotNull();
            refused("{\"" + field + "\":\"" + value + " ".repeat(33 - value.length()) + "\"}");
        }
    }

    @Test
    void anExplicitNullIsNoFilter() {
        assertThat(parse("{\"mobile\":null,\"trackingNumber\":null}"))
                .isEqualTo(new GuestOrderSearchRequests.Search(null, null, 0));
    }

    @Test
    void aNonStringFilterIsRefused() {
        for (String value : new String[] {"1", "true", "[]", "[\"01711000000\"]", "{}", "1.5"}) {
            refused("{\"mobile\":" + value + "}");
            refused("{\"trackingNumber\":" + value + "}");
        }
    }

    @Test
    void duplicateKeysTakeTheLastValueAsObserved() {
        assertThat(parse("{\"mobile\":\"bad\",\"mobile\":\"01711000000\"}").mobile()).isEqualTo(MOBILE);
    }

    @Test
    void unknownKeysBadPagesAndNonObjectBodiesAreRefused() {
        refused("{\"size\":20}");
        refused("{\"mobile\":\"01711000000\",\"email\":\"a@b.co\"}");
        for (String page : new String[] {"-1", "1.5", "\"0\"", "1000000000", "null", "true", "[]"}) {
            refused("{\"page\":" + page + "}");
        }
        for (String body : new String[] {"[]", "null", "\"x\"", "1", "true"}) refused(body);
        assertThatThrownBy(() -> GuestOrderSearchRequests.search(null)).isInstanceOf(InvalidRequestException.class);
    }
}
