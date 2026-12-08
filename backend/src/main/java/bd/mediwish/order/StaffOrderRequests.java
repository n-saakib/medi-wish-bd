package bd.mediwish.order;

import bd.mediwish.auth.InvalidRequestException;
import org.springframework.util.MultiValueMap;
import tools.jackson.databind.JsonNode;

import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;

/** Ticket 34 input parsing: the staff queue's {@code status} and {@code page}, the Order id and the confirm body. */
final class StaffOrderRequests {
    private static final Pattern PAGE = Pattern.compile("0|[1-9][0-9]{0,8}");
    private static final Set<String> QUEUE_KEYS = Set.of("status", "page");
    private static final Set<String> STATUSES = Set.of("PLACED", "CONFIRMED");
    /** The largest integer a JavaScript client holds exactly. */
    private static final long MAX_VERSION = (1L << 53) - 1;

    private StaffOrderRequests() {}

    /** {@code status} {@code null} means every status. */
    record Queue(String status, int page) {}

    /**
     * Only {@code status} ({@code PLACED} or {@code CONFIRMED}; absent means all) and {@code page} (0-based, absent
     * means 0). Any other key, a repeated or empty value, or a non-canonical number is 400.
     */
    static Queue queue(MultiValueMap<String, String> query) {
        if (!QUEUE_KEYS.containsAll(query.keySet())) throw new InvalidRequestException();
        String status = single(query, "status");
        if (status != null && !STATUSES.contains(status)) throw new InvalidRequestException();
        String page = single(query, "page");
        if (page != null && !PAGE.matcher(page).matches()) throw new InvalidRequestException();
        return new Queue(status, page == null ? 0 : Integer.parseInt(page));
    }

    /** As Ticket 33: a lower-case canonical UUID; anything else answers like an unknown Order. */
    static UUID orderId(String raw) {
        return OrderHistoryRequests.orderId(raw);
    }

    /** Exactly {@code {"version": n}} with a JSON integer 0 to 2^53-1; any other shape is 400. */
    static long confirmVersion(JsonNode body) {
        if (body == null || !body.isObject() || !Set.of("version").equals(Set.copyOf(body.propertyNames())))
            throw new InvalidRequestException();
        JsonNode value = body.get("version");
        if (!value.isIntegralNumber() || !value.canConvertToLong() || value.longValue() < 0
                || value.longValue() > MAX_VERSION) throw new InvalidRequestException();
        return value.longValue();
    }

    private static String single(MultiValueMap<String, String> query, String key) {
        List<String> values = query.get(key);
        if (values == null) return null;
        if (values.size() != 1 || values.getFirst() == null) throw new InvalidRequestException();
        return values.getFirst();
    }
}
