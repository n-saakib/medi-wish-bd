package bd.mediwish.notification;

import bd.mediwish.auth.InvalidRequestException;
import bd.mediwish.order.OrderNotFoundException;
import tools.jackson.databind.JsonNode;

import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;

/** Ticket 52 input parsing: the Order id path segment and the strict follow-up body. */
final class CustomerMessageRequests {
    /** As Ticket 33: a lower-case canonical UUID. */
    private static final Pattern ORDER_ID =
            Pattern.compile("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}");
    private static final Set<String> ITEM_KEYS = Set.of("event", "channel", "occurrence");
    /**
     * The per-request cap (D14): one triple is at most 69 bytes
     * ({@code {"event":"ORDER_OUT_FOR_DELIVERY","channel":"EMAIL","occurrence":200}}), so 200 triples, their 199 commas
     * and the 15-byte envelope are 14 014 bytes, inside the shared 16 KiB command body limit. The largest Order (437
     * items, Ticket 39: 20 revisions of two messages each on top of Ticket 41's 397) takes three requests (200 + 200 +
     * 37).
     */
    static final int MAX_MESSAGES = 200;
    /**
     * Validation ceiling for {@code occurrence}: Ticket 41's 200 History entries (one per status change) allow at most
     * 99 events of one repeated type, so 200 is safe (Ticket 39: at most 20 {@code ORDER_REVISED} events); the read
     * itself never clamps.
     */
    static final int MAX_OCCURRENCE = 200;

    private CustomerMessageRequests() {}

    /** A lower-case canonical UUID; anything else names no Order and answers like an unknown one. */
    static UUID orderId(String raw) {
        if (raw == null || !ORDER_ID.matcher(raw).matches()) throw new OrderNotFoundException();
        return UUID.fromString(raw);
    }

    /**
     * Exactly {@code {"messages":[{"event","channel","occurrence"}, ...]}}: 1 to {@value #MAX_MESSAGES} objects with
     * exactly those keys, {@code event} and {@code channel} strings naming a {@link NotificationEventType} and a
     * {@link NotificationChannel} constant, {@code occurrence} a JSON integer from 1 to {@value #MAX_OCCURRENCE} (not a
     * string, decimal or boolean), no triple repeated. Anything else is {@link InvalidRequestException}, which echoes
     * nothing.
     */
    static List<CustomerMessageViews.MessageKey> followUp(JsonNode body) {
        if (body == null || !body.isObject() || !Set.of("messages").equals(Set.copyOf(body.propertyNames())))
            throw new InvalidRequestException();
        JsonNode messages = body.get("messages");
        if (!messages.isArray() || messages.isEmpty() || messages.size() > MAX_MESSAGES)
            throw new InvalidRequestException();
        var keys = new LinkedHashSet<CustomerMessageViews.MessageKey>();
        for (JsonNode item : messages) {
            if (!item.isObject() || !ITEM_KEYS.equals(Set.copyOf(item.propertyNames())))
                throw new InvalidRequestException();
            var key = new CustomerMessageViews.MessageKey(value(NotificationEventType.class, item.get("event")),
                    value(NotificationChannel.class, item.get("channel")), occurrence(item.get("occurrence")));
            if (!keys.add(key)) throw new InvalidRequestException();
        }
        return List.copyOf(keys);
    }

    /** An integral JSON number (no fraction or exponent form) from 1 to {@link #MAX_OCCURRENCE}. */
    private static int occurrence(JsonNode value) {
        if (value == null || !value.isIntegralNumber() || !value.canConvertToInt()) throw new InvalidRequestException();
        int occurrence = value.intValue();
        if (occurrence < 1 || occurrence > MAX_OCCURRENCE) throw new InvalidRequestException();
        return occurrence;
    }

    private static <E extends Enum<E>> E value(Class<E> type, JsonNode value) {
        if (value == null || !value.isString()) throw new InvalidRequestException();
        try { return Enum.valueOf(type, value.asString()); }
        catch (IllegalArgumentException ignored) { throw new InvalidRequestException(); }
    }
}
