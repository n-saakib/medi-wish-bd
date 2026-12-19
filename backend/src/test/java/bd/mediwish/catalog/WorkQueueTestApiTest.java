package bd.mediwish.catalog;

import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Pure checks of {@link WorkQueueTestApi} (no database): its C2 body check must accept the contract's shape and refuse
 * each way a body can break it, and the SQL time control must refuse malformed input and cover exactly the columns of
 * e2e plan section 3.1. A helper that cannot fail would let every IT pass vacuously.
 */
class WorkQueueTestApiTest {
    @Test
    void acceptsAnEmptyAndAPopulatedBody() {
        assertThatCode(() -> WorkQueueTestApi.expectWorkQueues(body(queue -> { }))).doesNotThrowAnyException();
        var populated = body(map -> { });
        var queues = queues(populated);
        queues.set(0, queue("PLACED", 5, "2026-12-18T10:00:00.123456Z", List.of(2, 2, 1)));
        queues.set(9, queue("MESSAGES", 3, null, null));
        var load = load(populated);
        load.put("people", List.of(person("a-1", 3, 1), person("b-2", 2, 0)));
        load.put("totalPeople", 2);
        assertThatCode(() -> WorkQueueTestApi.expectWorkQueues(populated)).doesNotThrowAnyException();
    }

    @Test
    void acceptsEveryAsOfPrecisionAndNoOthers() {
        for (String asOf : List.of("2026-12-18T10:00:00Z", "2026-12-18T10:00:00.123Z", "2026-12-18T10:00:00.123456Z",
                "2026-12-18T10:00:00.123456789Z")) {
            var valid = body(map -> { });
            valid.put("asOf", asOf);
            assertThatCode(() -> WorkQueueTestApi.expectWorkQueues(valid)).doesNotThrowAnyException();
        }
        for (String asOf : List.of("2026-12-18T10:00:00.1Z", "2026-12-18T10:00:00.12345Z", "2026-12-18T10:00:00+06:00",
                "2026-12-18 10:00:00Z", "2026-12-18")) {
            var invalid = body(map -> { });
            invalid.put("asOf", asOf);
            refused(invalid);
        }
    }

    @Test
    void refusesWrongTopLevelKeysAndOrder() {
        var missing = body(map -> { });
        missing.remove("deliveryLoad");
        refused(missing);
        var extra = body(map -> { });
        extra.put("generatedBy", "x");
        refused(extra);
        var reordered = new LinkedHashMap<String, Object>();
        var source = body(map -> { });
        reordered.put("queues", source.get("queues"));
        reordered.put("asOf", source.get("asOf"));
        reordered.put("agingBoundaryHours", source.get("agingBoundaryHours"));
        reordered.put("deliveryLoad", source.get("deliveryLoad"));
        refused(reordered);
    }

    @Test
    void refusesBadBoundaries() {
        for (List<Object> boundaries : List.<List<Object>>of(List.of(24), List.of(24, 72, 96), List.of(72, 24),
                List.of(24, 24), List.of(0, 24), List.of(-1, 24), List.of("24", "72"))) {
            var invalid = body(map -> { });
            invalid.put("agingBoundaryHours", boundaries);
            refused(invalid);
        }
    }

    @Test
    void refusesAMissingExtraReorderedOrRenamedQueue() {
        var missing = body(map -> { });
        queues(missing).remove(9);
        refused(missing);
        var extra = body(map -> { });
        queues(extra).add(queue("EXTRA", 0, null, List.of(0, 0, 0)));
        refused(extra);
        var swapped = body(map -> { });
        var queues = queues(swapped);
        var first = queues.get(0);
        queues.set(0, queues.get(1));
        queues.set(1, first);
        refused(swapped);
        var renamed = body(map -> { });
        queues(renamed).set(3, queue("OUT", 0, null, List.of(0, 0, 0)));
        refused(renamed);
    }

    @Test
    void refusesQueueKeyOrderAndExtraQueueKeys() {
        var reordered = body(map -> { });
        var queue = new LinkedHashMap<String, Object>();
        queue.put("queue", "PLACED");
        queue.put("oldestSince", null);
        queue.put("count", 0);
        queue.put("aging", List.of(0, 0, 0));
        queues(reordered).set(0, queue);
        refused(reordered);
        var extra = body(map -> { });
        queues(extra).get(0).put("trackingNumber", "MW-0000-0000");
        refused(extra);
    }

    @Test
    void refusesAgingThatDoesNotSumToTheCountOrIsMalformed() {
        var unequal = body(map -> { });
        queues(unequal).set(0, queue("PLACED", 5, "2026-12-18T10:00:00Z", List.of(2, 2, 2)));
        refused(unequal);
        var negative = body(map -> { });
        queues(negative).set(0, queue("PLACED", 1, "2026-12-18T10:00:00Z", List.of(2, -1, 0)));
        refused(negative);
        var length = body(map -> { });
        queues(length).set(0, queue("PLACED", 1, "2026-12-18T10:00:00Z", List.of(1, 0)));
        refused(length);
        var absent = body(map -> { });
        queues(absent).set(0, queue("PLACED", 1, "2026-12-18T10:00:00Z", null));
        refused(absent);
    }

    @Test
    void refusesOldestSinceThatDisagreesWithTheCount() {
        var emptyWithDate = body(map -> { });
        queues(emptyWithDate).set(0, queue("PLACED", 0, "2026-12-18T10:00:00Z", List.of(0, 0, 0)));
        refused(emptyWithDate);
        var filledWithoutDate = body(map -> { });
        queues(filledWithoutDate).set(0, queue("PLACED", 1, null, List.of(1, 0, 0)));
        refused(filledWithoutDate);
        var badDate = body(map -> { });
        queues(badDate).set(0, queue("PLACED", 1, "yesterday", List.of(1, 0, 0)));
        refused(badDate);
    }

    @Test
    void refusesAnAgedMessagesQueue() {
        var withDate = body(map -> { });
        queues(withDate).set(9, queue("MESSAGES", 1, "2026-12-18T10:00:00Z", null));
        refused(withDate);
        var withAging = body(map -> { });
        queues(withAging).set(9, queue("MESSAGES", 1, null, List.of(1, 0, 0)));
        refused(withAging);
    }

    @Test
    void refusesBadDeliveryLoad() {
        var tooMany = body(map -> { });
        var people = new ArrayList<Object>();
        for (int i = 0; i < 51; i++) people.add(person("p-%02d".formatted(i), 1, 0));
        load(tooMany).put("people", people);
        load(tooMany).put("totalPeople", 51);
        refused(tooMany);
        var totalBelow = body(map -> { });
        load(totalBelow).put("people", List.of(person("a", 1, 0), person("b", 1, 0)));
        load(totalBelow).put("totalPeople", 1);
        refused(totalBelow);
        var idle = body(map -> { });
        load(idle).put("people", List.of(person("a", 0, 0)));
        load(idle).put("totalPeople", 1);
        refused(idle);
        var unsorted = body(map -> { });
        load(unsorted).put("people", List.of(person("a", 1, 0), person("b", 2, 0)));
        load(unsorted).put("totalPeople", 2);
        refused(unsorted);
        var extra = body(map -> { });
        var person = person("a", 1, 0);
        person.put("userId", "x");
        load(extra).put("people", List.of(person));
        load(extra).put("totalPeople", 1);
        refused(extra);
        var emptyName = body(map -> { });
        load(emptyName).put("people", List.of(person("", 1, 0)));
        load(emptyName).put("totalPeople", 1);
        refused(emptyName);
        var longName = body(map -> { });
        load(longName).put("people", List.of(person("x".repeat(51), 1, 0)));
        load(longName).put("totalPeople", 1);
        refused(longName);
    }

    @Test
    void refusesATrackingNumberShapedOrForbiddenKeyAnywhere() {
        var tracking = body(map -> { });
        queues(tracking).get(0).put("MW-ABCD-EFGH", 1);
        refused(tracking);
        var nested = body(map -> { });
        person("a", 1, 0);
        load(nested).put("people", List.of(person("a", 1, 0)));
        load(nested).put("totalPeople", 1);
        var deep = new LinkedHashMap<String, Object>();
        deep.put("orderId", "x");
        nested.put("extra", deep);
        refused(nested);
    }

    @Test
    void readsFiguresOutOfABody() {
        var body = body(map -> { });
        queues(body).set(0, queue("PLACED", 2, "2026-12-18T10:00:00Z", List.of(1, 1, 0)));
        load(body).put("people", List.of(person("a", 1, 2)));
        load(body).put("totalPeople", 7);
        assertThat(WorkQueueTestApi.count(body, "PLACED")).isEqualTo(2);
        assertThat(WorkQueueTestApi.counts(body)).containsEntry("PLACED", 2L).containsEntry("MESSAGES", 0L).hasSize(10);
        assertThat(WorkQueueTestApi.aging(body, "PLACED")).containsExactly(1L, 1L, 0L);
        assertThat(WorkQueueTestApi.aging(body, "MESSAGES")).isNull();
        assertThat(WorkQueueTestApi.oldest(body, "PLACED")).isEqualTo(java.time.Instant.parse("2026-12-18T10:00:00Z"));
        assertThat(WorkQueueTestApi.oldest(body, "CONFIRMED")).isNull();
        assertThat(WorkQueueTestApi.boundaries(body)).containsExactly(24, 72);
        assertThat(WorkQueueTestApi.totalPeople(body)).isEqualTo(7);
        assertThat(WorkQueueTestApi.person(body, "a")).containsEntry("out", 2);
        assertThat(WorkQueueTestApi.person(body, "zz")).isNull();
        assertThat(WorkQueueTestApi.withoutAsOf(body)).doesNotContainKey("asOf").containsKey("queues");
        assertThatThrownBy(() -> WorkQueueTestApi.queue(body, "NOPE")).isInstanceOf(AssertionError.class);
    }

    @Test
    void deltaIsPerQueue() {
        var before = body(map -> { });
        var after = body(map -> { });
        queues(after).set(0, queue("PLACED", 3, "2026-12-18T10:00:00Z", List.of(3, 0, 0)));
        assertThat(WorkQueueTestApi.delta(before, after)).containsEntry("PLACED", 3L).containsEntry("CONFIRMED", 0L);
    }

    @Test
    void ageStatementsCoverExactlyTheSectionThreePointOneColumns() {
        var statements = WorkQueueTestApi.ageStatements();
        assertThat(statements).hasSize(10).allSatisfy(sql -> {
            assertThat(sql).startsWith("UPDATE ").contains(" - ?::interval").endsWith(" = ?::uuid");
            assertThat(sql).doesNotContain("outbox_events").doesNotContain("notification_deliveries");
        });
        assertThat(statements).contains(
                "UPDATE orders SET placed_at = placed_at - ?::interval, dispatched_at = dispatched_at - ?::interval "
                        + "WHERE id = ?::uuid",
                "UPDATE refund_requests SET requested_at = requested_at - ?::interval, "
                        + "decided_at = decided_at - ?::interval WHERE order_id = ?::uuid",
                "UPDATE cod_collections SET collected_at = collected_at - ?::interval, "
                        + "recorded_at = recorded_at - ?::interval WHERE order_id = ?::uuid",
                "UPDATE refunds SET recorded_at = recorded_at - ?::interval WHERE order_id = ?::uuid",
                "UPDATE order_status_changes SET occurred_at = occurred_at - ?::interval WHERE order_id = ?::uuid",
                "UPDATE cancellation_request_notes SET noted_at = noted_at - ?::interval WHERE order_id = ?::uuid");
    }

    @Test
    void timeControlRefusesMalformedInput() {
        assertThatThrownBy(() -> WorkQueueTestApi.interval(null)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> WorkQueueTestApi.interval(Duration.ZERO)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> WorkQueueTestApi.interval(Duration.ofHours(-1)))
                .isInstanceOf(IllegalArgumentException.class);
        assertThat(WorkQueueTestApi.interval(Duration.ofHours(24))).isEqualTo("86400000000 microseconds");
        assertThat(WorkQueueTestApi.checkedInterval("30 hours")).isEqualTo("30 hours");
        for (String bad : new String[]{null, "", "0 hours", "-1 hours", "1 fortnight", "1 hours; DROP TABLE orders",
                "1hour", "1 hours'"}) {
            assertThatThrownBy(() -> WorkQueueTestApi.checkedInterval(bad)).as("interval %s", bad)
                    .isInstanceOf(IllegalArgumentException.class);
        }
        assertThat(WorkQueueTestApi.checkedId("0f9a4b5e-0000-4000-8000-000000000001"))
                .isEqualTo("0f9a4b5e-0000-4000-8000-000000000001");
        for (String bad : new String[]{null, "", "not-a-uuid", "0f9a4b5e-0000-4000-8000-000000000001'; --"}) {
            assertThatThrownBy(() -> WorkQueueTestApi.checkedId(bad)).as("id %s", bad)
                    .isInstanceOf(IllegalArgumentException.class);
        }
    }

    @Test
    void anchorsFollowD4() {
        assertThat(WorkQueueTestApi.anchor("PLACED").column()).isEqualTo("placed_at");
        assertThat(WorkQueueTestApi.anchor("CASH_TO_RECORD").table()).isEqualTo("orders");
        assertThat(WorkQueueTestApi.anchor("REFUNDS").column()).isEqualTo("requested_at");
        assertThat(WorkQueueTestApi.anchor("REFUNDS_TO_SEND").column()).isEqualTo("decided_at");
        assertThatThrownBy(() -> WorkQueueTestApi.anchor("MESSAGES")).isInstanceOf(IllegalArgumentException.class);
        assertThat(WorkQueueTestApi.anchorAtNow("0f9a4b5e-0000-4000-8000-000000000001", "REFUNDS",
                Duration.ofHours(72), false)).isEqualTo("UPDATE refund_requests SET requested_at = now() - interval "
                + "'259200000000 microseconds' WHERE order_id = '0f9a4b5e-0000-4000-8000-000000000001'::uuid "
                + "AND state = 'PENDING_REVIEW'");
        assertThat(WorkQueueTestApi.anchorAtNow("0f9a4b5e-0000-4000-8000-000000000001", "PLACED", Duration.ofHours(24),
                Duration.ofNanos(1_000))).isEqualTo("UPDATE orders SET placed_at = now() - interval "
                + "'86400000000 microseconds' + interval '1 microseconds' WHERE id = "
                + "'0f9a4b5e-0000-4000-8000-000000000001'::uuid");
    }

    // ---- Builders ----

    private static void refused(Map<String, Object> body) {
        assertThatThrownBy(() -> WorkQueueTestApi.expectWorkQueues(body)).isInstanceOf(AssertionError.class);
    }

    /** A valid, empty body (every count zero, no people) that {@code change} may then break. */
    private static Map<String, Object> body(Consumer<Map<String, Object>> change) {
        var body = new LinkedHashMap<String, Object>();
        body.put("asOf", "2026-12-18T10:00:00.123Z");
        body.put("agingBoundaryHours", List.of(24, 72));
        var queues = new ArrayList<Object>();
        for (String name : WorkQueueTestApi.QUEUES) {
            queues.add(name.equals("MESSAGES") ? queue(name, 0, null, null) : queue(name, 0, null, List.of(0, 0, 0)));
        }
        body.put("queues", queues);
        var load = new LinkedHashMap<String, Object>();
        load.put("people", new ArrayList<>());
        load.put("totalPeople", 0);
        body.put("deliveryLoad", load);
        change.accept(body);
        return body;
    }

    private static Map<String, Object> queue(String name, int count, String oldest, List<Integer> aging) {
        var queue = new LinkedHashMap<String, Object>();
        queue.put("queue", name);
        queue.put("count", count);
        queue.put("oldestSince", oldest);
        queue.put("aging", aging);
        return queue;
    }

    private static Map<String, Object> person(String username, int ready, int out) {
        var person = new LinkedHashMap<String, Object>();
        person.put("username", username);
        person.put("ready", ready);
        person.put("out", out);
        return person;
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> queues(Map<String, Object> body) {
        var queues = new ArrayList<Map<String, Object>>();
        for (Object entry : (List<Object>) body.get("queues")) queues.add((Map<String, Object>) entry);
        // Mutations must reach the body: swap the stored list for the mutable copy once.
        body.put("queues", new ArrayList<Object>(queues));
        return new LiveList((List<Object>) body.get("queues"));
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> load(Map<String, Object> body) {
        return (Map<String, Object>) body.get("deliveryLoad");
    }

    /** A typed view over the body's own queue list, so {@code set}, {@code add} and {@code remove} edit the body. */
    private static final class LiveList extends java.util.AbstractList<Map<String, Object>> {
        private final List<Object> backing;

        LiveList(List<Object> backing) { this.backing = backing; }

        @Override @SuppressWarnings("unchecked") public Map<String, Object> get(int index) {
            return (Map<String, Object>) backing.get(index);
        }

        @Override public int size() { return backing.size(); }

        @Override public Map<String, Object> set(int index, Map<String, Object> value) {
            @SuppressWarnings("unchecked") var old = (Map<String, Object>) backing.set(index, value);
            return old;
        }

        @Override public void add(int index, Map<String, Object> value) { backing.add(index, value); }

        @Override @SuppressWarnings("unchecked") public Map<String, Object> remove(int index) {
            return (Map<String, Object>) backing.remove(index);
        }
    }
}
