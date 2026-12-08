package bd.mediwish.order;

import bd.mediwish.auth.InvalidRequestException;
import tools.jackson.databind.JsonNode;

import java.util.EnumSet;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

/** Ticket 45 input parsing: the guest password regeneration command (plan D2). */
final class GuestPasswordRequests {
    private static final Pattern UUID_TEXT =
            Pattern.compile("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}");
    private static final Set<String> KEYS = Set.of("commandId", "credentialVersion", "methods", "outcome", "note");
    private static final int MAX_NOTE = 500;

    private GuestPasswordRequests() {}

    /** How staff verified the caller; declared in name order, so an {@link EnumSet} iterates sorted. */
    enum Method { ADDRESS, CALLBACK, OTHER, PRODUCTS }

    enum Outcome { VERIFIED, NOT_VERIFIED }

    /** {@code note} is the recorded reason; it never appears in the text form. */
    record Regenerate(UUID commandId, int credentialVersion, Set<Method> methods, Outcome outcome, String note) {
        @Override
        public String toString() {
            return "Regenerate[commandId=" + commandId + ", credentialVersion=" + credentialVersion + ", methods="
                    + methods + ", outcome=" + outcome + "]";
        }
    }

    /**
     * Exactly the five keys: a UUID command id (either case), a JSON integer version 1 to 2^31-1, 1 to 4 distinct known
     * methods, a known outcome and a note of 1 to 500 characters after stripping, with no control character but a line
     * feed. Anything else is 400.
     */
    static Regenerate regenerate(JsonNode body) {
        if (body == null || !body.isObject() || !KEYS.equals(Set.copyOf(body.propertyNames())))
            throw new InvalidRequestException();
        String id = text(body.get("commandId"));
        if (!UUID_TEXT.matcher(id).matches()) throw new InvalidRequestException();
        JsonNode version = body.get("credentialVersion");
        if (!version.isIntegralNumber() || !version.canConvertToInt() || version.intValue() < 1)
            throw new InvalidRequestException();
        return new Regenerate(UUID.fromString(id), version.intValue(), methods(body.get("methods")),
                value(Outcome.class, body.get("outcome")), note(body.get("note")));
    }

    /** The stored form: names joined by commas in name order. */
    static String methods(Set<Method> methods) {
        return EnumSet.copyOf(methods).stream().map(Enum::name).collect(Collectors.joining(","));
    }

    private static Set<Method> methods(JsonNode value) {
        if (!value.isArray() || value.isEmpty() || value.size() > Method.values().length)
            throw new InvalidRequestException();
        var methods = EnumSet.noneOf(Method.class);
        for (JsonNode item : value) {
            if (!methods.add(value(Method.class, item))) throw new InvalidRequestException();
        }
        return methods;
    }

    private static String note(JsonNode value) {
        String note = text(value).strip();
        if (note.isEmpty() || note.length() > MAX_NOTE
                || note.chars().anyMatch(c -> c != '\n' && Character.isISOControl(c)))
            throw new InvalidRequestException();
        return note;
    }

    private static String text(JsonNode value) {
        if (value == null || !value.isString()) throw new InvalidRequestException();
        return value.asString();
    }

    private static <E extends Enum<E>> E value(Class<E> type, JsonNode value) {
        try { return Enum.valueOf(type, text(value)); }
        catch (IllegalArgumentException ignored) { throw new InvalidRequestException(); }
    }
}
