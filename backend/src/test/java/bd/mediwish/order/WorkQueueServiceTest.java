package bd.mediwish.order;

import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * Ticket 48 U-B2 (implementation plan D1, D3, D5, D15, 5.1, 5.2): the service over a stubbed repository. Rows in any SQL
 * order come back in contract order; a missing, extra or repeated queue row is an {@link IllegalStateException} (a 500,
 * never a bounded error); {@code MESSAGES} carries {@code null}/{@code null}; a zero queue has no {@code oldestSince};
 * the boundaries are echoed in hours and passed to the repository; the load limit is 50 and {@code totalPeople} is
 * mapped; the statement names no schema and contains every {@code StaffOrderRepository} filter constant verbatim.
 *
 * <p>Assumptions, each living only in a private helper: {@code WorkQueueService(WorkQueueRepository, WorkQueueProperties)}
 * with {@code read()}; {@code WorkQueueRepository.queues(int first, int second)} returning
 * {@code List<QueueRow>} of {@code QueueRow(String queue, long count, Instant oldestSince, long first, long second,
 * long third, Instant asOf)} and {@code load(int limit)} returning {@code List<LoadRow>} of {@code LoadRow(String
 * username, long ready, long out, long total)}; the {@code WorkQueueViews} records named in {@link #queues} and
 * {@link #people}. Membership and bucketing are one SQL statement and are reviewed N/A here (implementation plan 11.1);
 * IT-48-02..05 prove them on PostgreSQL.
 */
class WorkQueueServiceTest {
    private static final Instant AS_OF = Instant.parse("2026-12-19T04:41:07.123456Z");
    private static final Instant SINCE = Instant.parse("2026-12-17T09:15:00Z");
    private static final List<String> ORDER = List.of("PLACED", "CONFIRMED", "READY_FOR_DELIVERY", "OUT_FOR_DELIVERY",
            "FAILED_DELIVERY", "REVIEW", "CASH_TO_RECORD", "REFUNDS", "REFUNDS_TO_SEND", "MESSAGES");

    private final WorkQueueRepository repository = mock(WorkQueueRepository.class);

    private WorkQueueService service(String... boundaries) {
        var durations = java.util.Arrays.stream(boundaries).map(Duration::parse).toList();
        return new WorkQueueService(repository, new WorkQueueProperties(durations));
    }

    private WorkQueueService service() {
        return service("PT24H", "PT72H");
    }

    private static WorkQueueRepository.QueueRow row(String queue, long count, Instant since, long a, long b, long c) {
        return new WorkQueueRepository.QueueRow(queue, count, since, a, b, c, AS_OF);
    }

    /** One empty row per queue, in contract order. */
    private static List<WorkQueueRepository.QueueRow> emptyRows() {
        var rows = new ArrayList<WorkQueueRepository.QueueRow>();
        for (String name : ORDER) rows.add(row(name, 0, null, 0, 0, 0));
        return rows;
    }

    private void stub(List<WorkQueueRepository.QueueRow> rows) {
        when(repository.queues(anyInt(), anyInt())).thenReturn(rows);
        when(repository.load(anyInt())).thenReturn(List.of());
    }

    private static List<WorkQueueViews.Queue> queues(WorkQueueViews.WorkQueues body) {
        return body.queues();
    }

    private static List<WorkQueueViews.Person> people(WorkQueueViews.WorkQueues body) {
        return body.deliveryLoad().people();
    }

    @Test
    void rowsInAnySqlOrderComeBackInContractOrder() {
        var rows = emptyRows();
        Collections.reverse(rows);
        stub(rows);
        assertThat(queues(service().read()).stream().map(WorkQueueViews.Queue::queue)).containsExactlyElementsOf(ORDER);

        Collections.shuffle(rows, new java.util.Random(48));
        stub(rows);
        assertThat(queues(service().read()).stream().map(WorkQueueViews.Queue::queue)).containsExactlyElementsOf(ORDER);
    }

    @Test
    void anythingButOneRowPerQueueIsAnIllegalState() {
        for (String missing : ORDER) {
            var rows = emptyRows();
            rows.removeIf(row -> row.queue().equals(missing));
            stub(rows);
            assertThatThrownBy(() -> service().read()).as("without %s", missing)
                    .isInstanceOf(IllegalStateException.class);
        }
        var extra = emptyRows();
        extra.add(row("PICKED_UP", 0, null, 0, 0, 0));
        stub(extra);
        assertThatThrownBy(() -> service().read()).as("an extra queue").isInstanceOf(IllegalStateException.class);

        var repeated = emptyRows();
        repeated.add(row("PLACED", 1, SINCE, 1, 0, 0));
        stub(repeated);
        assertThatThrownBy(() -> service().read()).as("a repeated queue").isInstanceOf(IllegalStateException.class);

        // Still ten rows, one of them renamed.
        var renamed = emptyRows();
        renamed.set(0, row("placed", 0, null, 0, 0, 0));
        stub(renamed);
        assertThatThrownBy(() -> service().read()).as("a renamed queue").isInstanceOf(IllegalStateException.class);
    }

    @Test
    void messagesCarryNullDatesAndNullAgingWhateverTheRowSays() {
        var rows = emptyRows();
        rows.set(9, row("MESSAGES", 3, null, 0, 0, 0));
        stub(rows);
        var messages = queues(service().read()).get(9);
        assertThat(messages.queue()).isEqualTo("MESSAGES");
        assertThat(messages.count()).isEqualTo(3);
        assertThat(messages.oldestSince()).isNull();
        assertThat(messages.aging()).isNull();

        // Even a row that carried an instant or buckets would not be shown: Failed messages are not aged (D4).
        rows.set(9, row("MESSAGES", 3, SINCE, 3, 0, 0));
        stub(rows);
        var forced = queues(service().read()).get(9);
        assertThat(forced.oldestSince()).isNull();
        assertThat(forced.aging()).isNull();
    }

    @Test
    void aQueueShowsItsOldestInstantAndBucketsAndAnEmptyOneNoInstant() {
        var rows = emptyRows();
        // An empty queue's row carries an instant here, which must be dropped.
        rows.replaceAll(row -> row(row.queue(), 0, SINCE, 0, 0, 0));
        rows.set(1, row("CONFIRMED", 6, SINCE, 4, 2, 0));
        rows.set(3, row("OUT_FOR_DELIVERY", 9, SINCE, 4, 4, 1));
        stub(rows);
        var body = service().read();
        assertThat(queues(body).get(1).count()).isEqualTo(6);
        assertThat(queues(body).get(1).oldestSince()).isEqualTo(SINCE);
        assertThat(queues(body).get(1).aging()).containsExactly(4L, 2L, 0L);
        assertThat(queues(body).get(3).aging()).containsExactly(4L, 4L, 1L);
        for (var queue : queues(body)) {
            if (List.of("CONFIRMED", "OUT_FOR_DELIVERY", "MESSAGES").contains(queue.queue())) continue;
            assertThat(queue.count()).as(queue.queue()).isZero();
            assertThat(queue.oldestSince()).as(queue.queue()).isNull();
            assertThat(queue.aging()).as(queue.queue()).containsExactly(0L, 0L, 0L);
        }
        assertThat(body.asOf()).isEqualTo(AS_OF);
    }

    @Test
    void boundariesAreEchoedInHoursAndPassedToTheRepository() {
        stub(emptyRows());
        assertThat(service().read().agingBoundaryHours()).containsExactly(24, 72);
        verify(repository).queues(24, 72);

        assertThat(service("PT12H", "PT48H").read().agingBoundaryHours()).containsExactly(12, 48);
        verify(repository).queues(12, 48);

        assertThat(service("P1D", "P7D").read().agingBoundaryHours()).containsExactly(24, 168);
        verify(repository).queues(24, 168);
    }

    @Test
    void theLoadLimitIsFiftyAndTheTotalIsMapped() {
        stub(emptyRows());
        when(repository.load(anyInt())).thenReturn(List.of(
                new WorkQueueRepository.LoadRow("rider.karim", 2, 3, 61),
                new WorkQueueRepository.LoadRow("rider.anika", 1, 2, 61)));

        var load = service().read().deliveryLoad();

        verify(repository).load(50);
        assertThat(load.totalPeople()).isEqualTo(61);
        assertThat(people(service().read())).extracting(WorkQueueViews.Person::username, WorkQueueViews.Person::ready,
                WorkQueueViews.Person::out).containsExactly(
                org.assertj.core.groups.Tuple.tuple("rider.karim", 2L, 3L),
                org.assertj.core.groups.Tuple.tuple("rider.anika", 1L, 2L));

        when(repository.load(anyInt())).thenReturn(List.of());
        var empty = service().read().deliveryLoad();
        assertThat(empty.people()).isEmpty();
        assertThat(empty.totalPeople()).isZero();
    }

    @Test
    void theQueuesStatementNamesNoSchemaAndEmbedsEveryFilterConstantVerbatim() {
        String statement = WorkQueueRepository.QUEUES;
        for (String filter : List.of(StaffOrderRepository.PENDING_FILTER, StaffOrderRepository.COLLECTION_DUE_FILTER,
                StaffOrderRepository.FAILED_MESSAGES_FILTER, StaffOrderRepository.REFUND_PENDING_FILTER,
                StaffOrderRepository.REFUND_APPROVED_FILTER)) {
            assertThat(statement).as("filter %s", filter.strip()).contains(filter);
        }
        assertThat(statement).containsPattern("(?i)\\bFROM\\s+orders\\b");
        // Unqualified names resolve in the connection's own schema, so a process reads only its own environment (T54).
        assertThat(statement).doesNotContainPattern("(?i)\\b(FROM|JOIN)\\s+\"?[a-z_][a-z0-9_]*\"?\\s*\\.");
        assertThat(WorkQueueRepository.LOAD).containsPattern("(?i)\\bFROM\\s+orders\\b")
                .containsPattern("(?i)\\bJOIN\\s+users\\b").contains("COLLATE \"C\"")
                .doesNotContainPattern("(?i)\\b(FROM|JOIN)\\s+\"?[a-z_][a-z0-9_]*\"?\\s*\\.");
    }
}
