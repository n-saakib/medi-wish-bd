package bd.mediwish.order;

import bd.mediwish.auth.InvalidRequestException;
import org.springframework.util.MultiValueMap;
import tools.jackson.databind.JsonNode;

import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * Ticket 33 input parsing: the history's only query key {@code page} and the detail path's Order id; Ticket 38 the
 * cancellation body; Ticket 35 the refund submit body (A2), shared by the account and guest routes.
 */
final class OrderHistoryRequests {
    private static final Pattern PAGE = Pattern.compile("0|[1-9][0-9]{0,8}");
    private static final Pattern ORDER_ID =
            Pattern.compile("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}");

    private OrderHistoryRequests() {}

    /** 0-based page; absent means 0. Any other key, a repeated or empty {@code page}, or a non-canonical number is 400. */
    static int page(MultiValueMap<String, String> query) {
        if (!query.keySet().stream().allMatch("page"::equals)) throw new InvalidRequestException();
        List<String> values = query.get("page");
        if (values == null) return 0;
        if (values.size() != 1) throw new InvalidRequestException();
        String raw = values.getFirst();
        if (raw == null || !PAGE.matcher(raw).matches()) throw new InvalidRequestException();
        return Integer.parseInt(raw);
    }

    /** Ticket 38 D5: the cancellation body is exactly {@code {}}; any key (a {@code version} too) or shape is 400. */
    static void cancel(JsonNode body) {
        if (body == null || !body.isObject() || !body.isEmpty()) throw new InvalidRequestException();
    }

    /**
     * Ticket 35 A2: exactly {@code {"reason": text}}, the text under the T37-REASON rule ({@link StaffOrderRequests#note})
     * and returned stripped. Any other shape is 400; the customer sends no amount (OD1).
     */
    static String refundReason(JsonNode body) {
        if (body == null || !body.isObject() || !Set.of("reason").equals(Set.copyOf(body.propertyNames())))
            throw new InvalidRequestException();
        return StaffOrderRequests.note(body.get("reason"));
    }

    /** A lower-case canonical UUID; anything else names no Order and answers like an unknown one. */
    static UUID orderId(String raw) {
        if (raw == null || !ORDER_ID.matcher(raw).matches()) throw new OrderNotFoundException();
        return UUID.fromString(raw);
    }
}
