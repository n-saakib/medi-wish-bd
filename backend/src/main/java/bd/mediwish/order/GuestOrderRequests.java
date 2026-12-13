package bd.mediwish.order;

import bd.mediwish.auth.InvalidRequestException;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.util.Set;
import java.util.regex.Pattern;

/**
 * Strict parsing of a guest Order lookup body (Ticket 30 D7, D8): exactly {@code trackingNumber} and {@code password},
 * both text. Every failure is {@link InvalidRequestException} ({@code 400}) without echo; a placement key is not an
 * accepted input (R1). Ticket 38 adds the cancellation body, exactly {@code {}} (D5).
 */
final class GuestOrderRequests {
    private static final Set<String> KEYS = Set.of("trackingNumber", "password");
    /** The canonical password: 12 Crockford Base32 symbols, no hyphens. */
    private static final Pattern PASSWORD = Pattern.compile("[0-9A-HJKMNP-TV-Z]{12}");

    private GuestOrderRequests() {}

    /** The normalized pair; its {@code toString()} shows neither value. */
    record Lookup(String trackingNumber, String password) {
        @Override
        public String toString() {
            return "Lookup[redacted]";
        }
    }

    static Lookup parse(byte[] body, ObjectMapper json) {
        JsonNode node = read(body, json);
        if (node == null || !node.isObject() || !KEYS.equals(Set.copyOf(node.propertyNames()))) {
            throw new InvalidRequestException();
        }
        return pair(node);
    }

    /** Ticket 38 D5: the guest cancellation body is exactly {@code {}}; any key or other shape is 400. */
    static void cancel(byte[] body, ObjectMapper json) {
        OrderHistoryRequests.cancel(read(body, json));
    }

    /** The normalized {@code trackingNumber} and {@code password} of an object whose keys the caller has checked. */
    static Lookup pair(JsonNode node) {
        String trackingNumber = TrackingNumbers.normalize(text(node, "trackingNumber"));
        String password = text(node, "password");
        // Non-ASCII is refused before upper-casing, as for the Tracking Number.
        if (password.chars().anyMatch(c -> c > 0x7F)) throw new InvalidRequestException();
        String canonical = GuestPasswords.canonical(password.strip());
        if (!PASSWORD.matcher(canonical).matches()) throw new InvalidRequestException();
        return new Lookup(trackingNumber, canonical);
    }

    static JsonNode read(byte[] body, ObjectMapper json) {
        if (body == null || body.length == 0) throw new InvalidRequestException();
        try {
            return json.readTree(body);
        } catch (JacksonException malformed) {
            throw new InvalidRequestException();
        }
    }

    static String text(JsonNode body, String name) {
        JsonNode value = body.get(name);
        if (value == null || !value.isString()) throw new InvalidRequestException();
        return value.stringValue();
    }
}
