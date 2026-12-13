package bd.mediwish.order;

import bd.mediwish.auth.InvalidRequestException;
import org.springframework.util.MultiValueMap;
import tools.jackson.databind.JsonNode;

import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * Ticket 34 input parsing: the staff queue's {@code status} and {@code page}, the Order id and the confirm body; Ticket
 * 37 adds the queue's {@code review} filter and the approve and reject bodies; Ticket 40 the {@code READY_FOR_DELIVERY}
 * filter and the ready and assignment body; Ticket 41 the {@code FAILED_DELIVERY} filter, the retry body (as ready), the
 * returned body (as confirm) and the failed-attempt body, whose note follows the rejection reason rule ({@link #note});
 * Ticket 52 the {@code messages=FAILED} filter; Ticket 38 the support cancellation body, as the rejection body.
 */
final class StaffOrderRequests {
    private static final Pattern PAGE = Pattern.compile("0|[1-9][0-9]{0,8}");
    private static final Set<String> QUEUE_KEYS = Set.of("status", "review", "messages", "page");
    private static final Set<String> STATUSES = Set.of("PLACED", "CONFIRMED", "READY_FOR_DELIVERY",
            DispatchRules.FAILED);
    private static final Set<String> REJECT_KEYS = Set.of("version", "reason");
    private static final Set<String> DISPATCH_KEYS = Set.of("version", "deliveryPersonId");
    private static final Set<String> FAILED_KEYS = Set.of("version", "note");
    private static final Pattern USER_ID =
            Pattern.compile("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}");
    private static final int MAX_REASON = 500;
    /** The largest integer a JavaScript client holds exactly. */
    private static final long MAX_VERSION = (1L << 53) - 1;

    private StaffOrderRequests() {}

    /**
     * {@code status} {@code null} means every status; {@code reviewPending} selects the Review queue instead, and
     * {@code failedMessages} (Ticket 52) the Orders with an open failed customer message.
     */
    record Queue(String status, boolean reviewPending, boolean failedMessages, int page) {}

    /** {@code reason} is staff-entered text sent to the customer; it never appears in the text form. */
    record Reject(long version, String reason) {
        @Override
        public String toString() {
            return "Reject[version=" + version + "]";
        }
    }

    /** Ticket 38: a support cancellation body; {@code reason} never appears in the text form (D10). */
    record Cancel(long version, String reason) {
        @Override
        public String toString() {
            return "Cancel[version=" + version + "]";
        }
    }

    /**
     * Ticket 40: the ready and assignment body (Ticket 41: also retry); the version the staff member saw and the chosen
     * delivery person.
     */
    record Dispatch(long version, UUID deliveryPersonId) {}

    /** Ticket 41: a failed-attempt body (delivery and staff routes); the note never appears in the text form (D24). */
    record Failed(long version, String note) {
        @Override
        public String toString() {
            return "Failed[version=" + version + "]";
        }
    }

    /**
     * Only {@code status} ({@code PLACED}, {@code CONFIRMED}, {@code READY_FOR_DELIVERY} or {@code FAILED_DELIVERY};
     * absent means all) or {@code review} (only {@code PENDING}, the Review queue) or {@code messages} (only
     * {@code FAILED}, Ticket 52), at most one of the three, and {@code page} (0-based, absent means 0). Any other key or
     * value, a repeated or empty value, or a non-canonical number is 400.
     */
    static Queue queue(MultiValueMap<String, String> query) {
        if (!QUEUE_KEYS.containsAll(query.keySet())) throw new InvalidRequestException();
        String status = single(query, "status");
        if (status != null && !STATUSES.contains(status)) throw new InvalidRequestException();
        String review = single(query, "review");
        if (review != null && (!"PENDING".equals(review) || status != null)) throw new InvalidRequestException();
        String messages = single(query, "messages");
        if (messages != null && (!"FAILED".equals(messages) || status != null || review != null))
            throw new InvalidRequestException();
        String page = single(query, "page");
        if (page != null && !PAGE.matcher(page).matches()) throw new InvalidRequestException();
        return new Queue(status, review != null, messages != null, page == null ? 0 : Integer.parseInt(page));
    }

    /** As Ticket 33: a lower-case canonical UUID; anything else answers like an unknown Order. */
    static UUID orderId(String raw) {
        return OrderHistoryRequests.orderId(raw);
    }

    /** Exactly {@code {"version": n}} with a JSON integer 0 to 2^53-1; any other shape is 400. */
    static long confirmVersion(JsonNode body) {
        if (body == null || !body.isObject() || !Set.of("version").equals(Set.copyOf(body.propertyNames())))
            throw new InvalidRequestException();
        return version(body.get("version"));
    }

    /** The approve body follows the confirm rule: exactly {@code {"version": n}}, no note (owner OQ5). */
    static long approveVersion(JsonNode body) {
        return confirmVersion(body);
    }

    /** Exactly {@code version} (as confirm) and {@code reason} under the free-text rule ({@link #note}). */
    static Reject reject(JsonNode body) {
        if (body == null || !body.isObject() || !REJECT_KEYS.equals(Set.copyOf(body.propertyNames())))
            throw new InvalidRequestException();
        return new Reject(version(body.get("version")), note(body.get("reason")));
    }

    /** Ticket 38 D10: exactly {@code version} (as confirm) and {@code reason} under the free-text rule ({@link #note}). */
    static Cancel cancel(JsonNode body) {
        var request = reject(body);
        return new Cancel(request.version(), request.reason());
    }

    /**
     * Ticket 41 failed attempt (OD2): exactly {@code version} (as confirm) and {@code note}, a free text under the
     * rejection reason rule ({@link #note}). Anything else is 400.
     */
    static Failed failed(JsonNode body) {
        if (body == null || !body.isObject() || !FAILED_KEYS.equals(Set.copyOf(body.propertyNames())))
            throw new InvalidRequestException();
        return new Failed(version(body.get("version")), note(body.get("note")));
    }

    /** Ticket 41 returned: exactly {@code {"version": n}}, as confirm (no note, OD2). */
    static long returnedVersion(JsonNode body) {
        return confirmVersion(body);
    }

    /**
     * Staff-entered free text (Ticket 37 reason, Ticket 41 failure note): a JSON string of 1 to 500 UTF-16 code units
     * after {@link String#strip()} (so whitespace-only is refused), with no control character but a line feed and no
     * unpaired surrogate (the database would store it as {@code ?}); returned stripped. Anything else is 400.
     */
    static String note(JsonNode value) {
        if (!value.isString()) throw new InvalidRequestException();
        String text = value.asString().strip();
        if (text.isEmpty() || text.length() > MAX_REASON
                || text.chars().anyMatch(c -> c != '\n' && Character.isISOControl(c))
                || text.codePoints().anyMatch(c -> c >= Character.MIN_SURROGATE && c <= Character.MAX_SURROGATE))
            throw new InvalidRequestException();
        return text;
    }

    /**
     * Ticket 40 ready and assignment (Ticket 41: also retry, OD4): exactly {@code version} (as confirm) and {@code deliveryPersonId}, a JSON string
     * holding a lower-case canonical UUID. Anything else is 400.
     */
    static Dispatch dispatch(JsonNode body) {
        if (body == null || !body.isObject() || !DISPATCH_KEYS.equals(Set.copyOf(body.propertyNames())))
            throw new InvalidRequestException();
        long version = version(body.get("version"));
        JsonNode person = body.get("deliveryPersonId");
        if (!person.isString() || !USER_ID.matcher(person.asString()).matches()) throw new InvalidRequestException();
        return new Dispatch(version, UUID.fromString(person.asString()));
    }

    private static long version(JsonNode value) {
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
