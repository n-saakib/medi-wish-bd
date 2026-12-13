package bd.mediwish.notification;

import java.util.Arrays;
import java.util.stream.Collectors;

/**
 * Ticket 35 (W21): the notification event types for tests outside this package, built from
 * {@link NotificationEventType#values()} so a new type needs no edit to the hard-coded SQL lists in
 * {@code NotificationTestApi}, {@code NotificationFailureViewIT} and {@code GuestPasswordEmailRegressionIT}.
 */
public final class NotificationEventTypes {
    private NotificationEventTypes() {}

    /** Every type as a quoted, comma-separated SQL list in declaration order, e.g. {@code 'ORDER_PLACED', ...}. */
    public static String sqlList() {
        return Arrays.stream(NotificationEventType.values()).map(type -> "'" + type.name() + "'")
                .collect(Collectors.joining(", "));
    }
}
