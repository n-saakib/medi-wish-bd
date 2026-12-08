package bd.mediwish.notification;

import bd.mediwish.auth.InvalidRequestException;
import bd.mediwish.order.OrderNotFoundException;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.http.MediaType;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * The staff notification status read (Admin and Moderator): one Order's events and deliveries by Tracking Number, as
 * states, attempt counts, outcome codes and times only. The Tracking Number travels in a JSON body, never in the URL;
 * any non-ASCII character is refused, then it is trimmed and upper-cased before the strict shape check. An unknown Tracking Number is a bounded 404.
 */
@RestController
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
class NotificationStatusController {
    static final String ROUTE = "/api/staff/orders/notification-status";
    private static final Pattern TRACKING_NUMBER =
            Pattern.compile("^MW-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$");

    private final NotificationRepository repository;
    private final TransactionTemplate read;

    NotificationStatusController(NotificationRepository repository, PlatformTransactionManager transactions) {
        this.repository = repository;
        this.read = new TransactionTemplate(transactions);
        this.read.setReadOnly(true);
        this.read.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
    }

    /** The status body: events by creation; an event with no delivery rows is {@code QUEUED}, else {@code PROCESSED}. */
    record Status(List<Event> events) {}

    /** Times are {@link Instant}s, which Jackson writes as ISO-8601 UTC strings (for example {@code ...T10:00:05.123456Z}). */
    record Event(String type, String state, Instant createdAt, List<Delivery> deliveries) {}

    record Delivery(String channel, String state, int attempts, String outcome, Instant nextAttemptAt,
                    Instant updatedAt) {}

    @PostMapping(value = ROUTE, consumes = MediaType.APPLICATION_JSON_VALUE)
    Status status(@RequestBody JsonNode body) {
        String trackingNumber = trackingNumber(body);
        List<NotificationRepository.StatusRow> rows = read.execute(status -> repository.status(trackingNumber));
        if (rows == null || rows.isEmpty()) throw new OrderNotFoundException();
        return project(rows);
    }

    /** Groups the rows by event in row order, then builds each event once with its deliveries in row order. */
    static Status project(List<NotificationRepository.StatusRow> rows) {
        Map<UUID, List<NotificationRepository.StatusRow>> byEvent = new LinkedHashMap<>();
        for (var row : rows) {
            if (row.eventId() != null) byEvent.computeIfAbsent(row.eventId(), id -> new ArrayList<>()).add(row);
        }
        List<Event> events = new ArrayList<>();
        for (var eventRows : byEvent.values()) {
            var first = eventRows.getFirst();
            List<Delivery> deliveries = eventRows.stream().filter(row -> row.channel() != null)
                    .map(row -> new Delivery(row.channel(), row.state(), row.attempts(), row.outcome(),
                            row.nextAttemptAt(), row.updatedAt())).toList();
            events.add(new Event(first.eventType(), deliveries.isEmpty() ? "QUEUED" : "PROCESSED", first.createdAt(),
                    deliveries));
        }
        return new Status(List.copyOf(events));
    }

    private static String trackingNumber(JsonNode body) {
        if (body == null || !body.isObject() || !Set.of("trackingNumber").equals(Set.copyOf(body.propertyNames()))) {
            throw new InvalidRequestException();
        }
        JsonNode value = body.get("trackingNumber");
        if (value == null || !value.isTextual()) throw new InvalidRequestException();
        String raw = value.asString();
        // Non-ASCII is refused before upper-casing, which would map for example 'ſ' to 'S' and 'ß' to "SS".
        if (raw.chars().anyMatch(c -> c > 0x7F)) throw new InvalidRequestException();
        String trackingNumber = raw.strip().toUpperCase(Locale.ROOT);
        if (!TRACKING_NUMBER.matcher(trackingNumber).matches()) throw new InvalidRequestException();
        return trackingNumber;
    }
}
