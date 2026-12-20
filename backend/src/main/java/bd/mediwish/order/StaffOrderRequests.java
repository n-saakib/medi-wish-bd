package bd.mediwish.order;

import bd.mediwish.auth.InvalidRequestException;
import bd.mediwish.user.BengaliDigits;
import org.springframework.util.MultiValueMap;
import tools.jackson.databind.JsonNode;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Instant;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * Ticket 34 input parsing: the staff queue's {@code status} and {@code page}, the Order id and the confirm body; Ticket
 * 37 adds the queue's {@code review} filter and the approve and reject bodies; Ticket 40 the {@code READY_FOR_DELIVERY}
 * filter and the ready and assignment body; Ticket 41 the {@code FAILED_DELIVERY} filter, the retry body (as ready), the
 * returned body (as confirm) and the failed-attempt body, whose note follows the rejection reason rule ({@link #note});
 * Ticket 42 the queue's {@code collection} filter and the collection record and void bodies.
 * Ticket 52 the {@code messages=FAILED} filter; Ticket 38 the support cancellation body, as the rejection body;
 * Ticket 39 the support-agreed revision body. Ticket 35 the {@code refund=PENDING} filter and the refund review body
 * (A3, A5); Ticket 36 the {@code refund=APPROVED} filter and the Refund record body (A2, A3). Ticket 43 the
 * Cancellation Request body and the coordination note body (D2, D19).
 */
final class StaffOrderRequests {
    private static final Pattern PAGE = Pattern.compile("0|[1-9][0-9]{0,8}");
    private static final Set<String> QUEUE_KEYS = Set.of("status", "review", "collection", "messages", "refund",
            "page");
    private static final Set<String> STATUSES = Set.of("PLACED", "CONFIRMED", "READY_FOR_DELIVERY",
            DispatchRules.FAILED);
    private static final Set<String> REFUND_FILTERS = Set.of("PENDING", "APPROVED");
    private static final Set<String> REJECT_KEYS = Set.of("version", "reason");
    private static final Set<String> DISPATCH_KEYS = Set.of("version", "deliveryPersonId");
    private static final Set<String> FAILED_KEYS = Set.of("version", "note");
    private static final Set<String> COORDINATION_NOTE_KEYS = Set.of("version", "note");
    private static final Set<String> CANCELLATION_REQUEST_KEYS = Set.of("version", "reason", "note");
    private static final Set<String> COLLECTION_KEYS = Set.of("version", "amount", "collectedAt", "note");
    private static final Set<String> VOID_KEYS = Set.of("version", "reason");
    private static final Set<String> REVISE_KEYS = Set.of("version", "changes", "note");
    private static final Set<String> CHANGE_KEYS = Set.of("line", "quantity");
    private static final Set<String> APPROVE_REFUND_KEYS = Set.of("version", "outcome", "amount", "reason");
    private static final Set<String> REJECT_REFUND_KEYS = Set.of("version", "outcome", "reason");
    private static final Set<String> RECORD_REFUND_KEYS = Set.of("version", "amount", "refundedOn", "reference", "note");
    /** Ticket 42 C2: canonical digits, at most 11 before and 2 after the point (the {@code NUMERIC(13,2)} column). */
    private static final Pattern AMOUNT = Pattern.compile("(0|[1-9][0-9]{0,10})(\\.[0-9]{1,2})?");
    /** Ticket 42 C2: UTC only, hours 00 to 23, minutes and seconds 00 to 59, at most 6 fraction digits. */
    private static final Pattern INSTANT = Pattern.compile(
            "[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](\\.[0-9]{1,6})?Z");
    /** Ticket 36 A2: a calendar date as {@code YYYY-MM-DD}; {@link LocalDate#parse} then refuses a date that is not real. */
    private static final Pattern DATE = Pattern.compile("[0-9]{4}-[0-9]{2}-[0-9]{2}");
    private static final Pattern USER_ID =
            Pattern.compile("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}");
    private static final int MAX_REASON = 500;
    /** Ticket 36 D8: the longest Refund reference. */
    private static final int MAX_REFERENCE = 100;
    /** Ticket 39 D2: an Order has at most 50 lines, and a new quantity is below the current one (at most 99). */
    private static final int MAX_LINES = 50;
    private static final int MAX_REVISED_QUANTITY = 98;
    /** The largest integer a JavaScript client holds exactly. */
    private static final long MAX_VERSION = (1L << 53) - 1;

    private StaffOrderRequests() {}

    /**
     * {@code status} {@code null} means every status; {@code reviewPending} selects the Review queue, (Ticket 42)
     * {@code collectionDue} the Cash to record queue, {@code failedMessages} (Ticket 52) the Orders with an open
     * failed customer message and {@code refund} (Ticket 35 {@code PENDING}, Ticket 36 {@code APPROVED}) the Orders with a
     * pending or an approved, unrecorded refund request instead; {@code refund} is {@code null} without that filter.
     */
    record Queue(String status, boolean reviewPending, boolean collectionDue, boolean failedMessages, String refund,
                 int page) {}

    /** Ticket 35 review outcomes (A3). */
    enum Outcome { APPROVE, REJECT }

    /**
     * Ticket 35 review body (A3): {@code amount} (scale 2) only for {@code APPROVE}, else {@code null}. The amount and
     * reason never appear in the text form (D16).
     */
    record Review(long version, Outcome outcome, BigDecimal amount, String reason) {
        @Override
        public String toString() {
            return "Review[version=" + version + ", outcome=" + outcome + "]";
        }
    }

    /**
     * Ticket 36 record body (A2): {@code note} is {@code null} or stripped; whether it may be {@code null} needs the
     * approval (D5). The amount, date, reference and note never appear in the text form (D18).
     */
    record RefundRecordBody(long version, BigDecimal amount, LocalDate refundedOn, String reference, String note) {
        @Override
        public String toString() {
            return "RefundRecordBody[version=" + version + "]";
        }
    }

    /** {@code reason} is staff-entered text sent to the customer; it never appears in the text form. */
    record Reject(long version, String reason) {
        @Override
        public String toString() {
            return "Reject[version=" + version + "]";
        }
    }

    /**
     * Ticket 43 D2: a Cancellation Request body; the note never appears in the text form (D16). {@code note} is
     * stripped.
     */
    record RequestCancellation(long version, CancellationRules.Reason reason, String note) {
        @Override
        public String toString() {
            return "RequestCancellation[version=" + version + ", reason=" + reason + "]";
        }
    }

    /** Ticket 43 D19: a coordination note body; the note never appears in the text form. {@code note} is stripped. */
    record CoordinationNote(long version, String note) {
        @Override
        public String toString() {
            return "CoordinationNote[version=" + version + "]";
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
     * Ticket 42 record body; the amount, time and note never appear in the text form (D18).
     * {@code note} is {@code null} or stripped; whether it may be {@code null} needs the payable total (OD5).
     */
    record Collection(long version, BigDecimal amount, Instant collectedAt, String note) {
        @Override
        public String toString() {
            return "Collection[version=" + version + "]";
        }
    }

    /**
     * Ticket 39 D2: a revision body; the lines, quantities and the agreement note never appear in the text form.
     * {@code note} is stripped.
     */
    record Revise(long version, List<RevisionRules.Change> changes, String note) {
        @Override
        public String toString() {
            return "Revise[version=" + version + "]";
        }
    }

    /** Ticket 42 void body; the reason never appears in the text form (D18). */
    record VoidCollection(long version, String reason) {
        @Override
        public String toString() {
            return "VoidCollection[version=" + version + "]";
        }
    }

    /**
     * Only one of {@code status} ({@code PLACED}, {@code CONFIRMED}, {@code READY_FOR_DELIVERY} or
     * {@code FAILED_DELIVERY}; absent means all), {@code review} (only {@code PENDING}, the Review queue), (Ticket 42)
     * {@code collection} (only {@code DUE}, the Cash to record queue), (Ticket 52) {@code messages} (only
     * {@code FAILED}) and (Ticket 35, Ticket 36) {@code refund} ({@code PENDING} or {@code APPROVED}), and {@code page} (0-based, absent means 0).
     * Any other key or value, two filters, a repeated or empty value, or a non-canonical number is 400.
     */
    static Queue queue(MultiValueMap<String, String> query) {
        if (!QUEUE_KEYS.containsAll(query.keySet())) throw new InvalidRequestException();
        String status = single(query, "status");
        if (status != null && !STATUSES.contains(status)) throw new InvalidRequestException();
        String review = single(query, "review");
        if (review != null && (!"PENDING".equals(review) || status != null)) throw new InvalidRequestException();
        String collection = single(query, "collection");
        if (collection != null && (!"DUE".equals(collection) || status != null || review != null))
            throw new InvalidRequestException();
        String messages = single(query, "messages");
        if (messages != null && (!"FAILED".equals(messages) || status != null || review != null || collection != null))
            throw new InvalidRequestException();
        String refund = single(query, "refund");
        if (refund != null && (!REFUND_FILTERS.contains(refund) || status != null || review != null
                || collection != null || messages != null)) throw new InvalidRequestException();
        String page = single(query, "page");
        if (page != null && !PAGE.matcher(page).matches()) throw new InvalidRequestException();
        return new Queue(status, review != null, collection != null, messages != null, refund,
                page == null ? 0 : Integer.parseInt(page));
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

    /** Ticket 38 D10: the support cancellation body follows the reject rule ({@link #reject}). */
    static Reject cancel(JsonNode body) {
        return reject(body);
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

    /**
     * Ticket 42 C2: exactly {@code version} (as confirm), {@code amount} (a JSON string of canonical digits with at
     * most 2 decimals, above zero, returned at scale 2), {@code collectedAt} (a UTC ISO-8601 string with seconds and at
     * most 6 fraction digits naming a real instant) and {@code note} ({@code null} or free text under {@link #note}).
     * Anything else is 400. The time bounds and the note rule need the locked Order and are checked by the service.
     */
    static Collection collection(JsonNode body) {
        if (body == null || !body.isObject() || !COLLECTION_KEYS.equals(Set.copyOf(body.propertyNames())))
            throw new InvalidRequestException();
        long version = version(body.get("version"));
        BigDecimal amount = amount(body.get("amount"));
        Instant collectedAt = instant(body.get("collectedAt"));
        JsonNode note = body.get("note");
        return new Collection(version, amount, collectedAt, note.isNull() ? null : note(note));
    }

    /**
     * Ticket 43 D2: exactly {@code version} (as confirm), {@code reason} (a JSON string, exactly {@code CUSTOMER_REQUEST}
     * or {@code STORE_CAUSED}) and {@code note} under {@link #note}. Anything else, a status, outcome or refund
     * included, is 400.
     */
    static RequestCancellation requestCancellation(JsonNode body) {
        if (body == null || !body.isObject()
                || !CANCELLATION_REQUEST_KEYS.equals(Set.copyOf(body.propertyNames())))
            throw new InvalidRequestException();
        long version = version(body.get("version"));
        JsonNode reason = body.get("reason");
        if (!reason.isString()) throw new InvalidRequestException();
        var code = switch (reason.asString()) {
            case "CUSTOMER_REQUEST" -> CancellationRules.Reason.CUSTOMER_REQUEST;
            case "STORE_CAUSED" -> CancellationRules.Reason.STORE_CAUSED;
            default -> throw new InvalidRequestException();
        };
        return new RequestCancellation(version, code, note(body.get("note")));
    }

    /** Ticket 43 D19: exactly {@code version} (as confirm) and {@code note} under {@link #note}; else 400. */
    static CoordinationNote coordinationNote(JsonNode body) {
        if (body == null || !body.isObject() || !COORDINATION_NOTE_KEYS.equals(Set.copyOf(body.propertyNames())))
            throw new InvalidRequestException();
        return new CoordinationNote(version(body.get("version")), note(body.get("note")));
    }

    /** Ticket 42 C3: exactly {@code version} (as confirm) and a required {@code reason} under {@link #note}. */
    static VoidCollection voidCollection(JsonNode body) {
        if (body == null || !body.isObject() || !VOID_KEYS.equals(Set.copyOf(body.propertyNames())))
            throw new InvalidRequestException();
        return new VoidCollection(version(body.get("version")), note(body.get("reason")));
    }

    /**
     * Ticket 39 D2: exactly {@code version} (as confirm), {@code changes} (1 to 50 objects, each exactly {@code line},
     * a JSON integer 1 to 50, and {@code quantity}, a JSON integer 0 to 98; no line twice) and {@code note} under
     * {@link #note}. Anything else, an addition, replacement or price included, is 400. Whether a line exists on the
     * Order and whether a quantity is lower need the locked Order and are checked by the service.
     */
    static Revise revise(JsonNode body) {
        if (body == null || !body.isObject() || !REVISE_KEYS.equals(Set.copyOf(body.propertyNames())))
            throw new InvalidRequestException();
        long version = version(body.get("version"));
        JsonNode array = body.get("changes");
        if (!array.isArray() || array.isEmpty() || array.size() > MAX_LINES) throw new InvalidRequestException();
        var changes = new ArrayList<RevisionRules.Change>(array.size());
        var lines = new HashSet<Integer>();
        for (JsonNode item : array) {
            if (!item.isObject() || !CHANGE_KEYS.equals(Set.copyOf(item.propertyNames())))
                throw new InvalidRequestException();
            int line = integer(item.get("line"), 1, MAX_LINES);
            if (!lines.add(line)) throw new InvalidRequestException();
            changes.add(new RevisionRules.Change(line, integer(item.get("quantity"), 0, MAX_REVISED_QUANTITY)));
        }
        return new Revise(version, List.copyOf(changes), note(body.get("note")));
    }

    /**
     * Ticket 35 A3: exactly {@code version} (as confirm), {@code outcome} ({@code "APPROVE"} or {@code "REJECT"}),
     * {@code amount} (as the Ticket 42 record amount: canonical digits, above zero, scale 2) present exactly for
     * {@code APPROVE}, and a required {@code reason} under {@link #note}. Anything else is 400; the floor and cap need
     * the locked Order and are checked by the service.
     */
    static Review refundReview(JsonNode body) {
        if (body == null || !body.isObject()) throw new InvalidRequestException();
        Set<String> keys = Set.copyOf(body.propertyNames());
        if (!APPROVE_REFUND_KEYS.equals(keys) && !REJECT_REFUND_KEYS.equals(keys)) throw new InvalidRequestException();
        long version = version(body.get("version"));
        JsonNode outcome = body.get("outcome");
        if (!outcome.isString()) throw new InvalidRequestException();
        Outcome decided = switch (outcome.asString()) {
            case "APPROVE" -> Outcome.APPROVE;
            case "REJECT" -> Outcome.REJECT;
            default -> throw new InvalidRequestException();
        };
        if ((decided == Outcome.APPROVE) != keys.contains("amount")) throw new InvalidRequestException();
        BigDecimal amount = decided == Outcome.APPROVE ? amount(body.get("amount")) : null;
        return new Review(version, decided, amount, note(body.get("reason")));
    }

    /**
     * Ticket 36 A2: exactly {@code version} (as confirm), {@code amount} (as the Ticket 42 record amount), {@code
     * refundedOn} (a JSON string {@code YYYY-MM-DD} naming a real date), {@code reference} (required, 1 to 100 UTF-16
     * units after strip, no control character and no U+2028/U+2029, D8) and {@code note} ({@code null} or free text under {@link #note}).
     * Anything else is 400. The floor, the approval, the note rule and the date bounds need the locked Order and are
     * checked by the service.
     */
    static RefundRecordBody refundRecord(JsonNode body) {
        if (body == null || !body.isObject() || !RECORD_REFUND_KEYS.equals(Set.copyOf(body.propertyNames())))
            throw new InvalidRequestException();
        long version = version(body.get("version"));
        BigDecimal amount = amount(body.get("amount"));
        LocalDate refundedOn = date(body.get("refundedOn"));
        String reference = text(body.get("reference"), MAX_REFERENCE, false);
        JsonNode note = body.get("note");
        return new RefundRecordBody(version, amount, refundedOn, reference, note.isNull() ? null : note(note));
    }

    /** Ticket 41 returned: exactly {@code {"version": n}}, as confirm (no note, OD2). */
    static long returnedVersion(JsonNode body) {
        return confirmVersion(body);
    }

    /**
     * Free text (Ticket 37 reason, Ticket 41 failure note; Ticket 35 refund reasons, the customer's included): a JSON
     * string of 1 to 500 UTF-16 code units after {@link String#strip()} (so whitespace-only is refused), with no
     * control character but a line feed and no unpaired surrogate (the database would store it as {@code ?}); returned
     * stripped. Anything else is 400.
     */
    static String note(JsonNode value) {
        return text(value, MAX_REASON, true);
    }

    /**
     * {@link #note}'s rule for any {@code max} length; {@code lineFeed} allows a line feed. A single line ({@code
     * lineFeed} false) also refuses U+2028 and U+2029, the Unicode line and paragraph separators (Ticket 36 D8).
     */
    private static String text(JsonNode value, int max, boolean lineFeed) {
        if (!value.isString()) throw new InvalidRequestException();
        String text = value.asString().strip();
        if (text.isEmpty() || text.length() > max
                || text.chars().anyMatch(c -> (!lineFeed || c != '\n') && Character.isISOControl(c))
                || !lineFeed && text.chars().anyMatch(c -> c == '\u2028' || c == '\u2029')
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

    private static BigDecimal amount(JsonNode value) {
        if (!value.isString()) throw new InvalidRequestException();
        // Ticket 65: Bengali digits typed in the amount become Latin before the canonical-digits check.
        String typed = BengaliDigits.toLatin(value.asString());
        if (!AMOUNT.matcher(typed).matches()) throw new InvalidRequestException();
        BigDecimal amount = new BigDecimal(typed).setScale(2, RoundingMode.UNNECESSARY);
        if (amount.signum() <= 0) throw new InvalidRequestException();
        return amount;
    }

    private static LocalDate date(JsonNode value) {
        if (!value.isString() || !DATE.matcher(value.asString()).matches()) throw new InvalidRequestException();
        try {
            return LocalDate.parse(value.asString());
        } catch (DateTimeParseException e) {
            throw new InvalidRequestException();
        }
    }

    private static Instant instant(JsonNode value) {
        if (!value.isString() || !INSTANT.matcher(value.asString()).matches()) throw new InvalidRequestException();
        try {
            return Instant.parse(value.asString());
        } catch (DateTimeParseException e) {
            throw new InvalidRequestException();
        }
    }

    private static int integer(JsonNode value, int min, int max) {
        if (!value.isIntegralNumber() || !value.canConvertToInt() || value.intValue() < min || value.intValue() > max)
            throw new InvalidRequestException();
        return value.intValue();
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
