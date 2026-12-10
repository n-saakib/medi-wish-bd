package bd.mediwish.catalog;

import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatIllegalArgumentException;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Ticket 52: the pure parts of the {@link NotificationTestApi} extensions, without an application. */
class NotificationTestApiTest {
    private static final Instant T0 = Instant.parse("2026-12-10T08:00:00.123456Z");
    private static final String KEY = "ABCDEFGHJKMNPQRSTVWX";
    private static final String OTHER = "0123456789ABCDEFGHJK";

    /** A fake worker: each pass makes one call for {@code callKey} and leaves the delivery as scripted. */
    private static final class FakeDriver implements NotificationTestApi.Driver {
        final List<String> requestedEvents = new ArrayList<>();
        final List<Integer> requestedOccurrences = new ArrayList<>();
        int events = 1;
        final List<ControlledNotificationProviders.Call> calls = new ArrayList<>();
        final List<String> states;
        final String callKey;
        int attempts;

        FakeDriver(String callKey, String... states) {
            this.callKey = callKey;
            this.states = List.of(states);
        }

        @Override public void runOnce(Instant at) {
            if (attempts < states.size() && (attempts == 0 || !at.isBefore(nextAfter(attempts)))) {
                attempts++;
                calls.add(new ControlledNotificationProviders.Call("SMS", callKey, "synthetic", null, "synthetic"));
            }
        }

        @Override public int events(String tracking, String eventType) { return events; }

        @Override public NotificationTestApi.Delivery delivery(String tracking, String eventType, int occurrence,
                                                               String channel) {
            requestedEvents.add(eventType);
            requestedOccurrences.add(occurrence);
            String state = states.get(attempts - 1);
            Instant next = state.equals("PENDING") ? nextAfter(attempts) : null;
            return new NotificationTestApi.Delivery(channel, KEY, state, attempts,
                    state.equals("PENDING") ? "PROVIDER_UNAVAILABLE" : "REJECTED", next, null);
        }

        private Instant nextAfter(int attempt) {
            Instant at = T0;
            for (int i = 1; i <= attempt; i++) at = at.plus(backoff(i));
            return at;
        }

        @Override public List<ControlledNotificationProviders.Call> calls() { return List.copyOf(calls); }

        @Override public int maxAttempts() { return 5; }

        @Override public Duration backoff(int attempt) { return Duration.ofSeconds(30L * attempt); }
    }

    @Test
    void theOldSignatureDrivesOrderPlaced() throws Exception {
        var driver = new FakeDriver(KEY, "FAILED");
        var drive = NotificationTestApi.driveToTerminal(driver, "MW-ABCD-EFGH", "SMS", T0);
        assertThat(drive).singleElement().extracting(NotificationTestApi.Delivery::state).isEqualTo("FAILED");
        assertThat(driver.requestedEvents).containsOnly("ORDER_PLACED");
    }

    @Test
    void aRetryingDeliveryIsDrivenAtEachDueTimeAndNotEarlier() throws Exception {
        var driver = new FakeDriver(KEY, "PENDING", "PENDING", "FAILED");
        var drive = NotificationTestApi.driveToTerminal(driver, "MW-ABCD-EFGH", "ORDER_CONFIRMED", "EMAIL", T0);
        assertThat(drive).extracting(NotificationTestApi.Delivery::attempts).containsExactly(1, 2, 3);
        assertThat(driver.calls).hasSize(3);
    }

    @Test
    void theEventOverloadReadsTheNamedEvent() throws Exception {
        var driver = new FakeDriver(KEY, "FAILED");
        NotificationTestApi.driveToTerminal(driver, "MW-ABCD-EFGH", "ORDER_REJECTED", "SMS", T0);
        assertThat(driver.requestedEvents).containsOnly("ORDER_REJECTED");
    }

    @Test
    void theOccurrenceOverloadReadsThatOccurrenceAndTheOtherFormRefusesARepeatedType() throws Exception {
        var driver = new FakeDriver(KEY, "FAILED");
        driver.events = 2;
        NotificationTestApi.driveToTerminal(driver, "MW-ABCD-EFGH", "ORDER_OUT_FOR_DELIVERY", 2, "SMS", T0);
        assertThat(driver.requestedOccurrences).containsOnly(2);

        var repeated = new FakeDriver(KEY, "FAILED");
        repeated.events = 2;
        assertThatIllegalArgumentException().isThrownBy(() -> NotificationTestApi.driveToTerminal(repeated,
                "MW-ABCD-EFGH", "ORDER_OUT_FOR_DELIVERY", "SMS", T0)).withMessageContaining("occurrence");
        assertThat(repeated.calls).as("nothing driven").isEmpty();

        var single = new FakeDriver(KEY, "FAILED");
        NotificationTestApi.driveToTerminal(single, "MW-ABCD-EFGH", "ORDER_DELIVERED", "SMS", T0);
        assertThat(single.requestedOccurrences).containsOnly(1);
    }

    @Test
    void theFormsWithoutAnOccurrenceRefuseARepeatedType() {
        NotificationTestApi.singleEvent(0, "ORDER_PLACED");
        NotificationTestApi.singleEvent(1, "ORDER_OUT_FOR_DELIVERY");
        assertThatIllegalArgumentException()
                .isThrownBy(() -> NotificationTestApi.singleEvent(2, "ORDER_DELIVERY_FAILED"))
                .withMessageContaining("ORDER_DELIVERY_FAILED");
    }

    @Test
    void aCallForAnotherDeliveryFailsTheDrive() {
        var driver = new FakeDriver(OTHER, "FAILED");
        assertThatThrownBy(() -> NotificationTestApi.driveToTerminal(driver, "MW-ABCD-EFGH",
                "ORDER_OUT_FOR_DELIVERY", "SMS", T0)).isInstanceOf(AssertionError.class)
                .hasMessageContaining("another delivery");
    }

    @Test
    void onlyCallsAfterTheStartIndexAreChecked() {
        var earlier = new ControlledNotificationProviders.Call("SMS", OTHER, "synthetic", null, "synthetic");
        var target = new ControlledNotificationProviders.Call("SMS", KEY, "synthetic", null, "synthetic");
        assertThat(NotificationTestApi.assertOnlyTarget(List.of(earlier, target), 1, "SMS", KEY)).isEqualTo(2);
        assertThat(NotificationTestApi.assertOnlyTarget(List.of(earlier), 5, "SMS", KEY)).isEqualTo(1);
        assertThatThrownBy(() -> NotificationTestApi.assertOnlyTarget(List.of(target, earlier), 0, "SMS", KEY))
                .isInstanceOf(AssertionError.class);
    }

    @Test
    void theOtherChannelHasItsOwnScriptAndIsIgnored() {
        var email = new ControlledNotificationProviders.Call("EMAIL", OTHER, "synthetic", "synthetic", "synthetic");
        var target = new ControlledNotificationProviders.Call("SMS", KEY, "synthetic", null, "synthetic");
        assertThat(NotificationTestApi.assertOnlyTarget(List.of(email, target), 0, "SMS", KEY)).isEqualTo(2);
    }

    @Test
    void triggerEventsAreWhitelisted() {
        assertThat(NotificationTestApi.checkedEvents("INSERT")).isEqualTo("INSERT");
        assertThat(NotificationTestApi.checkedEvents("UPDATE")).isEqualTo("UPDATE");
        assertThat(NotificationTestApi.checkedEvents("INSERT OR UPDATE")).isEqualTo("INSERT OR UPDATE");
        for (String events : new String[] {"DELETE", "insert", "INSERT OR DELETE", "TRUNCATE", "", " INSERT",
                "INSERT; DROP TABLE orders", null}) {
            assertThatIllegalArgumentException().as(String.valueOf(events))
                    .isThrownBy(() -> NotificationTestApi.checkedEvents(events));
        }
    }

    @Test
    void unsafeTableNamesAreRefused() {
        assertThat(NotificationTestApi.checkedTable("notification_deliveries")).isEqualTo("notification_deliveries");
        for (String table : new String[] {"Orders", "orders;", "orders x", "public.orders", "", "a".repeat(64),
                "orders--", null}) {
            assertThatIllegalArgumentException().as(String.valueOf(table))
                    .isThrownBy(() -> NotificationTestApi.checkedTable(table));
        }
    }

    @Test
    void findAffectedStopsAtTheLastPage() throws Exception {
        var pages = List.of(page(3, "MW-AAAA-AAA1", "MW-AAAA-AAA2"), page(3, "MW-AAAA-AAA3"));
        var read = new ArrayList<Integer>();
        NotificationTestApi.PageReader reader = n -> {
            read.add(n);
            if (n >= pages.size()) throw new AssertionError("read past the last page");
            return pages.get(n);
        };

        assertThat(NotificationTestApi.findAffected(reader, "MW-AAAA-AAA3")).isPresent();
        assertThat(read).containsExactly(0, 1);
        read.clear();
        assertThat(NotificationTestApi.findAffected(reader, "MW-ZZZZ-ZZZZ")).isEmpty();
        assertThat(read).containsExactly(0, 1);
        read.clear();
        assertThat(NotificationTestApi.findAffected(reader, "MW-AAAA-AAA1")).isPresent();
        assertThat(read).containsExactly(0);
    }

    @Test
    void findAffectedStopsAtAnEmptyPage() throws Exception {
        var read = new ArrayList<Integer>();
        NotificationTestApi.PageReader reader = n -> {
            read.add(n);
            return page(0);
        };
        assertThat(NotificationTestApi.findAffected(reader, "MW-AAAA-AAA1")).isEmpty();
        assertThat(read).containsExactly(0);
    }

    @Test
    void seedTargetsFollowTheShapeConstraint() {
        Instant now = T0;
        var rejected = NotificationTestApi.seedTarget("FAILED", "REJECTED", "SMS", false, 5, now, null);
        assertThat(rejected.updatedAt()).as("alert-neutral: kept").isNull();
        assertThat(rejected.nextAttemptAt()).isNull();

        var noContact = NotificationTestApi.seedTarget("FAILED", "NO_RECIPIENT", "EMAIL", true, 5, now, null);
        assertThat(noContact.updatedAt()).isNull();

        var exhausted = NotificationTestApi.seedTarget("FAILED", "PROVIDER_UNAVAILABLE", "SMS", false, 5, now, null);
        assertThat(exhausted.attempts()).isEqualTo(5);
        assertThat(exhausted.updatedAt()).as("outside the exhausted window").isEqualTo(now.minus(Duration.ofHours(2)));

        for (String outcome : List.of("PROVIDER_UNKNOWN", "INTERRUPTED")) {
            assertThat(NotificationTestApi.seedTarget("UNKNOWN", outcome, "SMS", false, 5, now, null).updatedAt())
                    .isEqualTo(now.minus(Duration.ofHours(2)));
        }
        assertThat(NotificationTestApi.seedTarget("FAILED", "LOCAL_FAILURE", "EMAIL", true, 5, now, null).updatedAt())
                .isEqualTo(now.minus(Duration.ofHours(2)));

        var retrying = NotificationTestApi.seedTarget("PENDING", "PROVIDER_UNAVAILABLE", "SMS", false, 5, now, null);
        assertThat(retrying.attempts()).isEqualTo(1);
        assertThat(retrying.nextAttemptAt()).isEqualTo(now.plus(Duration.ofHours(1)));

        Instant recent = now.minusSeconds(5);
        assertThat(NotificationTestApi.seedTarget("FAILED", "PROVIDER_UNAVAILABLE", "SMS", false, 5, now, recent)
                .updatedAt()).as("explicit time wins").isEqualTo(recent);
    }

    @Test
    void seedTargetsRefuseImpossibleShapes() {
        Instant now = T0;
        for (String[] refused : new String[][] {
                {"FAILED", "NO_RECIPIENT", "SMS", "true"},          // SMS always has the delivery mobile
                {"FAILED", "NO_RECIPIENT", "EMAIL", "false"},       // a guest Order has no EMAIL delivery
                {"UNKNOWN", "REJECTED", "SMS", "false"},
                {"UNKNOWN", "PROVIDER_UNAVAILABLE", "SMS", "false"},
                {"SENT", "REJECTED", "SMS", "false"},
                {"SENDING", "PROVIDER_UNKNOWN", "SMS", "false"},
                {"PENDING", "REJECTED", "SMS", "false"},
                {"FAILED", "PROVIDER_UNKNOWN", "SMS", "false"},
                {"FAILED", "REJECTED", "PUSH", "false"},
                {"FAILED", "rejected", "SMS", "false"}}) {
            assertThatIllegalArgumentException().as(String.join("/", refused)).isThrownBy(() ->
                    NotificationTestApi.seedTarget(refused[0], refused[1], refused[2],
                            Boolean.parseBoolean(refused[3]), 5, now, null));
        }
    }

    @Test
    void triplesBuildTheFollowUpBodyInOrder() {
        assertThat(NotificationTestApi.triples("ORDER_PLACED/SMS", "ORDER_OUT_FOR_DELIVERY/EMAIL#2")).isEqualTo(Map.of(
                "messages", List.of(Map.of("event", "ORDER_PLACED", "channel", "SMS", "occurrence", 1),
                        Map.of("event", "ORDER_OUT_FOR_DELIVERY", "channel", "EMAIL", "occurrence", 2))));
        List<Object> keys = new ArrayList<>(((Map<?, ?>) ((List<?>) NotificationTestApi.triples("ORDER_PLACED/SMS#3")
                .get("messages")).getFirst()).keySet());
        assertThat(keys).containsExactly("event", "channel", "occurrence");
        for (String bad : new String[] {"ORDER_PLACED", "ORDER_PLACED/SMS#1#2", "ORDER_PLACED/SMS/1"}) {
            assertThatIllegalArgumentException().as(bad).isThrownBy(() -> NotificationTestApi.triples(bad));
        }
    }

    @Test
    void theWindowRoundsToMicroseconds() {
        Instant raw = Instant.parse("2026-12-10T08:00:00.123456789Z");
        assertThat(NotificationTestApi.Window.floor(raw)).isEqualTo(raw.truncatedTo(ChronoUnit.MICROS));
        assertThat(NotificationTestApi.Window.ceiling(raw))
                .isEqualTo(raw.truncatedTo(ChronoUnit.MICROS).plus(1, ChronoUnit.MICROS));
        assertThat(NotificationTestApi.Window.ceiling(T0)).isEqualTo(T0);
        var window = new NotificationTestApi.Window(T0, T0.plusSeconds(1));
        assertThat(window.contains(T0)).isTrue();
        assertThat(window.contains(T0.plusSeconds(1))).isTrue();
        assertThat(window.contains(T0.minusNanos(1000))).isFalse();
    }

    private static Map<String, Object> page(long total, String... trackings) {
        var items = new ArrayList<Map<String, Object>>();
        for (String tracking : trackings) items.add(Map.of("trackingNumber", tracking));
        return Map.of("items", items, "page", 0, "size", 20, "totalItems", (int) total);
    }
}
