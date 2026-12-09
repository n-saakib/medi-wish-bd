package bd.mediwish.monitoring;

/**
 * The service alerts of Ticket 53; {@link AlertRules} decides when each fires. Security alerts belong to Ticket 63 and
 * release 1 has no backup alerts.
 */
public enum OperationalAlert {
    /** The signal read failed at this check (any runtime failure, a database outage first of all). */
    DATABASE_UNAVAILABLE,
    /** This process's enabled worker has not completed a pass for {@code worker-stall-after}. */
    NOTIFICATION_WORKER_STALLED,
    /** The oldest overdue notification work is at least {@code pending-age-alert} old. */
    NOTIFICATIONS_OVERDUE,
    /** A delivery ended in a service failure within {@code exhausted-window}. */
    NOTIFICATIONS_EXHAUSTED,
    /** Non-actuator {@code 5xx} answers grew by at least {@code http-server-errors-alert} since the previous check. */
    HTTP_SERVER_ERRORS
}
