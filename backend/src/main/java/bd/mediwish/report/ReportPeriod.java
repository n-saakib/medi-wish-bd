package bd.mediwish.report;

import bd.mediwish.auth.InvalidRequestException;
import org.springframework.util.MultiValueMap;

import java.time.Instant;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.time.temporal.ChronoUnit;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * An accepted report period: its name (a preset or {@code CUSTOM}) and inclusive Asia/Dhaka dates. The query is either
 * {@code period} alone or {@code from} and {@code to} together; anything else is {@code 400}.
 */
record ReportPeriod(String name, LocalDate from, LocalDate to) {
    private static final Set<String> KEYS = Set.of("period", "from", "to");
    private static final Map<String, Integer> PRESET_DAYS = Map.of("TODAY", 1, "LAST_7_DAYS", 7, "LAST_30_DAYS", 30);
    private static final Pattern DATE = Pattern.compile("[0-9]{4}-[0-9]{2}-[0-9]{2}");
    private static final int MAX_DAYS = 366;

    static ReportPeriod parse(MultiValueMap<String, String> query, LocalDate today) {
        if (!KEYS.containsAll(query.keySet())
                || query.values().stream().anyMatch(values -> values.size() != 1 || values.getFirst().isEmpty())) {
            throw new InvalidRequestException();
        }
        String preset = query.getFirst("period");
        String from = query.getFirst("from");
        String to = query.getFirst("to");
        if (preset != null) {
            Integer days = PRESET_DAYS.get(preset);
            if (days == null || from != null || to != null) throw new InvalidRequestException();
            return new ReportPeriod(preset, today.minusDays(days - 1), today);
        }
        if (from == null || to == null) throw new InvalidRequestException();
        LocalDate first = date(from);
        LocalDate last = date(to);
        if (first.isAfter(last) || last.isAfter(today) || ChronoUnit.DAYS.between(first, last) >= MAX_DAYS) {
            throw new InvalidRequestException();
        }
        return new ReportPeriod("CUSTOM", first, last);
    }

    private static LocalDate date(String value) {
        if (!DATE.matcher(value).matches()) throw new InvalidRequestException();
        try {
            return LocalDate.parse(value);
        } catch (DateTimeParseException impossible) {
            throw new InvalidRequestException();
        }
    }

    /** The first instant of {@code from} in Dhaka, inclusive. */
    Instant start() {
        return from.atStartOfDay(ReportCalendar.ZONE).toInstant();
    }

    /** The first instant after {@code to} in Dhaka, exclusive. */
    Instant end() {
        return to.plusDays(1).atStartOfDay(ReportCalendar.ZONE).toInstant();
    }
}
