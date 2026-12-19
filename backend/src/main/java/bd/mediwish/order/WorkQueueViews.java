package bd.mediwish.order;

import java.time.Instant;
import java.util.List;

/**
 * Ticket 48 response of {@code GET /api/staff/work-queues}: counts, ages and delivery-person usernames only, identical
 * for Admin and Moderator. Record order is the JSON key order; {@code null} is serialized, never omitted.
 */
final class WorkQueueViews {
    private WorkQueueViews() {}

    /** {@code asOf} is the database time of the read; the boundaries are in hours, as configured. */
    record WorkQueues(Instant asOf, List<Integer> agingBoundaryHours, List<Queue> queues, DeliveryLoad deliveryLoad) {}

    /**
     * One queue. {@code oldestSince} is null when the queue is empty; for {@code MESSAGES} it and {@code aging} are always
     * null. Otherwise {@code aging} holds three counts that sum to {@code count}.
     */
    record Queue(String queue, long count, Instant oldestSince, List<Long> aging) {}

    /** At most 50 people, busiest first; {@code totalPeople} counts every assignee with Ready or Out Orders. */
    record DeliveryLoad(List<Person> people, long totalPeople) {}

    record Person(String username, long ready, long out) {}
}
