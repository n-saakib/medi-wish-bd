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
    private static final Set<String> ITEM_KEYS = Set.of("event", "channel");
    /** Four event types times two channels, each pair unique per Order. */
    static final int MAX_MESSAGES = NotificationEventType.values().length * NotificationChannel.values().length;

    private CustomerMessageRequests() {}

    /** A lower-case canonical UUID; anything else names no Order and answers like an unknown one. */
    static UUID orderId(String raw) {
        if (raw == null || !ORDER_ID.matcher(raw).matches()) throw new OrderNotFoundException();
        return UUID.fromString(raw);
    }

    /**
     * Exactly {@code {"messages":[{"event","channel"}, ...]}}: 1 to 8 objects with exactly those keys, each a string
     * naming a {@link NotificationEventType} and a {@link NotificationChannel} constant, no pair repeated. Anything else
     * is {@link InvalidRequestException}, which echoes nothing.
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
                    value(NotificationChannel.class, item.get("channel")));
            if (!keys.add(key)) throw new InvalidRequestException();
        }
        return List.copyOf(keys);
    }

    private static <E extends Enum<E>> E value(Class<E> type, JsonNode value) {
        if (value == null || !value.isString()) throw new InvalidRequestException();
        try { return Enum.valueOf(type, value.asString()); }
        catch (IllegalArgumentException ignored) { throw new InvalidRequestException(); }
    }
}
