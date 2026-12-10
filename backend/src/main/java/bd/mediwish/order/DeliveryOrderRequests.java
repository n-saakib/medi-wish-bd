package bd.mediwish.order;

import bd.mediwish.auth.InvalidRequestException;
import org.springframework.util.MultiValueMap;
import tools.jackson.databind.JsonNode;

import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * Ticket 40 input parsing for the delivery routes (contract 4.5): the list's {@code status} and {@code page}, the Order
 * id (as Ticket 33) and the pickup body (as the Ticket 34 confirm); Ticket 41 the delivered body (as pickup) and the
 * failed body (as the staff failed body: {@code version} and a note under the Ticket 37 reason rule).
 */
final class DeliveryOrderRequests {
    private static final Pattern PAGE = Pattern.compile("0|[1-9][0-9]{0,8}");
    private static final Set<String> KEYS = Set.of("status", "page");
    private static final Set<String> STATUSES = Set.of(DispatchRules.READY, DispatchRules.OUT);

    private DeliveryOrderRequests() {}

    /** The list filter and 0-based page. */
    record Query(String status, int page) {}

    /**
     * Exactly {@code status} (required: {@code READY_FOR_DELIVERY} or {@code OUT_FOR_DELIVERY}) and optional
     * {@code page} (0-based, absent means 0). Any other key or value, a repeated or empty value, or a non-canonical
     * number is 400.
     */
    static Query list(MultiValueMap<String, String> query) {
        if (!KEYS.containsAll(query.keySet())) throw new InvalidRequestException();
        String status = single(query, "status");
        if (status == null || !STATUSES.contains(status)) throw new InvalidRequestException();
        String page = single(query, "page");
        if (page != null && !PAGE.matcher(page).matches()) throw new InvalidRequestException();
        return new Query(status, page == null ? 0 : Integer.parseInt(page));
    }

    /** A lower-case canonical UUID; anything else answers like an Order outside the caller's list. */
    static UUID orderId(String raw) {
        return OrderHistoryRequests.orderId(raw);
    }

    /** Exactly {@code {"version": n}} with a JSON integer 0 to 2^53-1; any other shape is 400. */
    static long pickupVersion(JsonNode body) {
        return StaffOrderRequests.confirmVersion(body);
    }

    /** Ticket 41 delivered: exactly {@code {"version": n}}, as pickup (no note, OD2). */
    static long deliveredVersion(JsonNode body) {
        return StaffOrderRequests.confirmVersion(body);
    }

    /** Ticket 41 failed attempt: exactly {@code version} and {@code note} (OD2); any other shape is 400. */
    static StaffOrderRequests.Failed failedBody(JsonNode body) {
        return StaffOrderRequests.failed(body);
    }

    private static String single(MultiValueMap<String, String> query, String key) {
        List<String> values = query.get(key);
        if (values == null) return null;
        if (values.size() != 1 || values.getFirst() == null) throw new InvalidRequestException();
        return values.getFirst();
    }
}
