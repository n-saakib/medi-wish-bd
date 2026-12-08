package bd.mediwish.order;

import bd.mediwish.auth.InvalidRequestException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * Ticket 32 input parsing (plan D6): the guest password email command is exactly {@code commandId} (a UUID, either
 * case), {@code trackingNumber} and {@code password} (parsed as the Ticket 30 lookup). No address is accepted: any other
 * key, such as {@code email} or {@code to}, is {@link InvalidRequestException} ({@code 400}) without echo.
 */
final class GuestPasswordEmailRequests {
    private static final Set<String> KEYS = Set.of("commandId", "trackingNumber", "password");
    private static final Pattern UUID_TEXT =
            Pattern.compile("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}");

    private GuestPasswordEmailRequests() {}

    /** The parsed command; {@code password} is canonical. Its {@code toString()} shows only the command id. */
    record Send(UUID commandId, String trackingNumber, String password) {
        @Override
        public String toString() {
            return "Send[commandId=" + commandId + "]";
        }
    }

    static Send parse(byte[] body, ObjectMapper json) {
        JsonNode node = GuestOrderRequests.read(body, json);
        if (node == null || !node.isObject() || !KEYS.equals(Set.copyOf(node.propertyNames()))) {
            throw new InvalidRequestException();
        }
        String id = GuestOrderRequests.text(node, "commandId");
        if (!UUID_TEXT.matcher(id).matches()) throw new InvalidRequestException();
        var pair = GuestOrderRequests.pair(node);
        return new Send(UUID.fromString(id), pair.trackingNumber(), pair.password());
    }
}
