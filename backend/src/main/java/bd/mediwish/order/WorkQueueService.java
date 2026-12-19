package bd.mediwish.order;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Ticket 48: the current outstanding work as counts and ages, whenever the work was placed (implementation plan D3-D7).
 * Both statements run in one repeatable-read snapshot, so the queue counts and the delivery load agree and {@code asOf}
 * (the database's {@code now()}) is honest: every change committed before it is included.
 */
@Service
class WorkQueueService {
    /** The fixed queue set and order (D3), equal to the staff queue's filter names. */
    static final List<String> QUEUES = List.of("PLACED", "CONFIRMED", "READY_FOR_DELIVERY", "OUT_FOR_DELIVERY",
            "FAILED_DELIVERY", "REVIEW", "CASH_TO_RECORD", "REFUNDS", "REFUNDS_TO_SEND", "MESSAGES");
    private static final String NOT_AGED = "MESSAGES";
    static final int LOAD_LIMIT = 50;

    private final WorkQueueRepository queues;
    private final int first;
    private final int second;

    WorkQueueService(WorkQueueRepository queues, WorkQueueProperties properties) {
        this.queues = queues;
        this.first = (int) properties.agingBoundaries().get(0).toHours();
        this.second = (int) properties.agingBoundaries().get(1).toHours();
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    WorkQueueViews.WorkQueues read() {
        var rows = queues.queues(first, second);
        Map<String, WorkQueueRepository.QueueRow> byName = new HashMap<>();
        for (var row : rows) byName.put(row.queue(), row);
        // Anything but exactly one row per queue is a defect (a 500), never a bounded error.
        if (rows.size() != QUEUES.size() || !byName.keySet().equals(Set.copyOf(QUEUES))) {
            throw new IllegalStateException("Unexpected work queue rows");
        }
        var views = QUEUES.stream().map(name -> view(byName.get(name))).toList();
        var people = queues.load(LOAD_LIMIT);
        var load = new WorkQueueViews.DeliveryLoad(
                people.stream().map(row -> new WorkQueueViews.Person(row.username(), row.ready(), row.out())).toList(),
                people.isEmpty() ? 0 : people.get(0).total());
        return new WorkQueueViews.WorkQueues(rows.get(0).asOf(), List.of(first, second), views, load);
    }

    /** Failed messages are not aged (D4); an empty queue has no oldest instant. */
    private static WorkQueueViews.Queue view(WorkQueueRepository.QueueRow row) {
        if (row.queue().equals(NOT_AGED)) return new WorkQueueViews.Queue(row.queue(), row.count(), null, null);
        return new WorkQueueViews.Queue(row.queue(), row.count(), row.count() == 0 ? null : row.oldestSince(),
                List.of(row.first(), row.second(), row.third()));
    }
}
