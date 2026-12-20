package bd.mediwish.order;

import bd.mediwish.auth.InvalidRequestException;
import bd.mediwish.user.BengaliDigits;
import bd.mediwish.user.IdentifierFormats;
import tools.jackson.databind.JsonNode;

import java.util.Set;

/**
 * Ticket 44 input parsing: the strict staff guest-Order search body {@code {mobile?, trackingNumber?, page?}}. A
 * filter is optional (absent or {@code null} means none); a present filter is normalized to its stored form or the
 * request is 400. Nothing typed is echoed or logged.
 */
final class GuestOrderSearchRequests {
    private static final Set<String> KEYS = Set.of("mobile", "trackingNumber", "page");
    private static final int MAX_TEXT = 32;
    private static final int MAX_PAGE = 999_999_999;

    private GuestOrderSearchRequests() {}

    /** {@code mobile} and {@code trackingNumber} are {@code null} for no filter, else in their stored form. */
    record Search(String mobile, String trackingNumber, int page) {}

    static Search search(JsonNode body) {
        if (body == null || !body.isObject() || !KEYS.containsAll(body.propertyNames())) throw new InvalidRequestException();
        String mobile = text(body, "mobile");
        String trackingNumber = text(body, "trackingNumber");
        return new Search(mobile == null ? null : mobile(mobile),
                trackingNumber == null ? null : TrackingNumbers.normalize(trackingNumber), page(body.get("page")));
    }

    /**
     * Typed mobile to the stored 11 digits: Bengali digits become Latin first (Ticket 65), then ASCII only, spaces and {@code -} removed, and a {@code +880} or
     * {@code 880} prefix before 10 digits becomes {@code 0} (a {@code +} is allowed only there). Anything else is 400.
     */
    static String mobile(String typed) {
        String raw = BengaliDigits.toLatin(typed);
        if (raw.chars().anyMatch(c -> c > 0x7F)) throw new InvalidRequestException();
        String value = raw.replace(" ", "").replace("-", "");
        if (value.matches("\\+?880[0-9]{10}")) value = "0" + value.substring(value.length() - 10);
        if (!IdentifierFormats.isMobile(value)) throw new InvalidRequestException();
        return value;
    }

    /** {@code null} when absent or JSON null; a non-string, blank or over-long value is 400. */
    private static String text(JsonNode body, String key) {
        JsonNode value = body.get(key);
        if (value == null || value.isNull()) return null;
        if (!value.isTextual() || value.asString().length() > MAX_TEXT || value.asString().isBlank())
            throw new InvalidRequestException();
        return value.asString();
    }

    private static int page(JsonNode value) {
        if (value == null) return 0;
        if (!value.isIntegralNumber() || !value.canConvertToLong() || value.longValue() < 0
                || value.longValue() > MAX_PAGE) throw new InvalidRequestException();
        return value.intValue();
    }
}
