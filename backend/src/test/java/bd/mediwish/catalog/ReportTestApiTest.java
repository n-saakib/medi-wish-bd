package bd.mediwish.catalog;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Ticket 50 (e2e plan section 5): the pure parts of {@link ReportTestApi}: the fixture weeks and Dhaka instants, the
 * query builders, the figure arithmetic and the C3 body check, which must accept the plan example and refuse every
 * deviation, since the integration tests rely on it for the shape of every report.
 */
class ReportTestApiTest {
    private static Map<String, Object> body() {
        var body = new LinkedHashMap<String, Object>();
        body.put("period", "LAST_7_DAYS");
        body.put("from", "2026-12-10");
        body.put("to", "2026-12-16");
        body.put("timezone", "Asia/Dhaka");
        body.put("asOf", "2026-12-16T04:41:07.123456Z");
        body.put("ordersPlaced", 46);
        body.put("originalOrderValue", "58420.00");
        body.put("collected", "41905.00");
        body.put("refunded", "2140.00");
        body.put("netCollections", "39765.00");
        return body;
    }

    private static Map<String, Object> with(String key, Object value) {
        var body = body();
        body.put(key, value);
        return body;
    }

    @Test
    void theWeeksAreSevenDaysApartOnMondaysInThePast() {
        assertThat(ReportTestApi.week(0)).isEqualTo(LocalDate.of(2026, 1, 5));
        for (int k = 0; k < ReportTestApi.WEEKS; k++) {
            assertThat(ReportTestApi.week(k).getDayOfWeek()).isEqualTo(DayOfWeek.MONDAY);
            if (k > 0) assertThat(ReportTestApi.week(k)).isEqualTo(ReportTestApi.week(k - 1).plusDays(7));
        }
        assertThat(ReportTestApi.week(ReportTestApi.WEEKS - 1)).isBefore(LocalDate.of(2026, 12, 10));
        assertThatThrownBy(() -> ReportTestApi.week(-1)).isInstanceOf(AssertionError.class);
        assertThatThrownBy(() -> ReportTestApi.week(ReportTestApi.WEEKS)).isInstanceOf(AssertionError.class);
        assertThat(ReportTestApi.FUTURE).isAfter(ReportTestApi.week(ReportTestApi.WEEKS - 1).plusDays(6));
    }

    @Test
    void dhakaInstantsAreSixHoursAheadOfUtc() {
        var monday = LocalDate.of(2026, 1, 12);
        assertThat(ReportTestApi.midnight(monday)).isEqualTo(Instant.parse("2026-01-11T18:00:00Z"));
        assertThat(ReportTestApi.dhaka(monday, 23, 59)).isEqualTo(Instant.parse("2026-01-12T17:59:00Z"));
        assertThat(ReportTestApi.dhaka(monday, 0, 0)).isEqualTo(ReportTestApi.midnight(monday));
        assertThat(ReportTestApi.dhakaDate(Instant.parse("2026-01-11T17:59:59.999999Z"))).isEqualTo(
                LocalDate.of(2026, 1, 11));
        assertThat(ReportTestApi.dhakaDate(Instant.parse("2026-01-11T18:00:00Z"))).isEqualTo(monday);
    }

    @Test
    void theQueryBuildersEncodeValuesAndKeepTheOrder() {
        assertThat(ReportTestApi.period("TODAY")).isEqualTo("?period=TODAY");
        assertThat(ReportTestApi.range(LocalDate.of(2026, 1, 5), LocalDate.of(2026, 1, 11)))
                .isEqualTo("?from=2026-01-05&to=2026-01-11");
        assertThat(ReportTestApi.query("from", "2026-01-05", "to", "2026-01-11")).isEqualTo("?from=2026-01-05&to=2026-01-11");
        assertThat(ReportTestApi.query("from", " 2026-01-05")).isEqualTo("?from=+2026-01-05");
        assertThat(ReportTestApi.query("from", "+02026-01-05")).isEqualTo("?from=%2B02026-01-05");
        assertThat(ReportTestApi.query("from", "05/01/2026")).isEqualTo("?from=05%2F01%2F2026");
        assertThat(ReportTestApi.query("period", "")).isEqualTo("?period=");
        assertThat(ReportTestApi.query("from", "2026-01-05", "from", "2026-01-06"))
                .isEqualTo("?from=2026-01-05&from=2026-01-06");
        assertThatThrownBy(() -> ReportTestApi.query("from")).isInstanceOf(AssertionError.class);
    }

    @Test
    void figuresAddSubtractAndDeriveTheNetAtScaleTwo() {
        var one = ReportTestApi.Figures.of(1, "1040.00", "0.00", "0.00");
        var two = ReportTestApi.Figures.of(0, "0", "1040", "1040.00");
        assertThat(one.plus(two)).isEqualTo(ReportTestApi.Figures.of(1, "1040.00", "1040.00", "1040.00"));
        assertThat(one.plus(two).minus(two)).isEqualTo(one);
        assertThat(two.net()).isEqualByComparingTo("0.00");
        assertThat(one.net()).isEqualByComparingTo("0.00");
        assertThat(ReportTestApi.Figures.of(0, "0.00", "0.00", "1040.00").net()).isEqualByComparingTo("-1040.00");
        assertThat(ReportTestApi.Figures.none()).isEqualTo(ReportTestApi.Figures.of(0, "0.00", "0.00", "0.00"));
        assertThat(ReportTestApi.Figures.of(2, "5", "5", "5")).as("scale is normalised")
                .isEqualTo(ReportTestApi.Figures.of(2, "5.00", "5.00", "5.00"));
    }

    @Test
    void thePlanExampleIsAccepted() {
        var report = ReportTestApi.expectReport(body());
        assertThat(report.period()).isEqualTo("LAST_7_DAYS");
        assertThat(report.from()).isEqualTo(LocalDate.of(2026, 12, 10));
        assertThat(report.to()).isEqualTo(LocalDate.of(2026, 12, 16));
        assertThat(report.ordersPlaced()).isEqualTo(46);
        assertThat(report.figures()).isEqualTo(ReportTestApi.Figures.of(46, "58420.00", "41905.00", "2140.00"));
        assertThat(report.netCollections()).isEqualByComparingTo("39765.00");
    }

    @Test
    void aNegativeNetAndEveryAsOfFormAreAccepted() {
        var negative = body();
        negative.put("collected", "0.00");
        negative.put("refunded", "1040.00");
        negative.put("netCollections", "-1040.00");
        assertThat(ReportTestApi.expectReport(negative).netCollections()).isEqualByComparingTo("-1040.00");
        for (String asOf : new String[] {"2026-12-16T04:41:07Z", "2026-12-16T04:41:07.123Z",
                "2026-12-16T04:41:07.123456Z", "2026-12-16T04:41:07.123456789Z"}) {
            assertThat(ReportTestApi.expectReport(with("asOf", asOf)).asOf()).isEqualTo(asOf);
        }
        for (String period : new String[] {"TODAY", "LAST_7_DAYS", "LAST_30_DAYS", "CUSTOM"}) {
            assertThat(ReportTestApi.expectReport(with("period", period)).period()).isEqualTo(period);
        }
    }

    @Test
    void sameAsIgnoresOnlyAsOf() {
        var first = ReportTestApi.expectReport(body());
        assertThat(first.sameAs(ReportTestApi.expectReport(with("asOf", "2026-12-16T04:41:08Z")))).isTrue();
        assertThat(first.sameAs(ReportTestApi.expectReport(with("period", "CUSTOM")))).isFalse();
        var more = with("ordersPlaced", 47);
        assertThat(first.sameAs(ReportTestApi.expectReport(more))).isFalse();
    }

    @Test
    void aBodyWithAnyKeyChangeIsRefused() {
        var extra = body();
        extra.put("customerId", "x");
        assertThatThrownBy(() -> ReportTestApi.expectReport(extra)).isInstanceOf(AssertionError.class);
        var missing = body();
        missing.remove("timezone");
        assertThatThrownBy(() -> ReportTestApi.expectReport(missing)).isInstanceOf(AssertionError.class);
        var keys = new ArrayList<>(body().entrySet());
        var swapped = new LinkedHashMap<String, Object>();
        swapped.put(keys.get(1).getKey(), keys.get(1).getValue());
        swapped.put(keys.get(0).getKey(), keys.get(0).getValue());
        keys.subList(2, keys.size()).forEach(entry -> swapped.put(entry.getKey(), entry.getValue()));
        assertThatThrownBy(() -> ReportTestApi.expectReport(swapped)).as("order").isInstanceOf(AssertionError.class);
    }

    @ParameterizedTest
    @ValueSource(strings = {"period", "from", "to", "timezone", "asOf", "ordersPlaced", "originalOrderValue",
            "collected", "refunded", "netCollections"})
    void aMistypedValueIsRefused(String key) {
        assertThatThrownBy(() -> ReportTestApi.expectReport(with(key, 7.5))).as(key).isInstanceOf(AssertionError.class);
        assertThatThrownBy(() -> ReportTestApi.expectReport(with(key, null))).as(key).isInstanceOf(AssertionError.class);
    }

    @Test
    void everyDeviationOfAValueIsRefused() {
        for (var wrong : new Map[] {Map.of("period", "custom"), Map.of("period", "TODAY2"),
                Map.of("from", "2026-12-17"), Map.of("from", "2026-2-1"), Map.of("to", "2026-12-9"),
                Map.of("timezone", "UTC"), Map.of("timezone", "Asia/Kolkata"),
                Map.of("asOf", "2026-12-16T04:41:07+06:00"), Map.of("asOf", "2026-12-16T04:41:07.1Z"),
                Map.of("asOf", "2026-12-16T04:41:07.12345Z"), Map.of("asOf", "2026-12-16 04:41:07Z"),
                Map.of("ordersPlaced", -1), Map.of("ordersPlaced", "46"), Map.of("ordersPlaced", 46L),
                Map.of("originalOrderValue", "58420"), Map.of("originalOrderValue", "58420.0"),
                Map.of("originalOrderValue", "58,420.00"), Map.of("originalOrderValue", "-1.00"),
                Map.of("collected", "1e3"), Map.of("collected", "-0.01"), Map.of("refunded", "-0.01"),
                Map.of("refunded", "2140.001"), Map.of("netCollections", "39765.01"),
                Map.of("netCollections", "39765")}) {
            @SuppressWarnings("unchecked") Map<String, Object> change = wrong;
            var altered = body();
            altered.putAll(change);
            assertThatThrownBy(() -> ReportTestApi.expectReport(altered)).as(change.toString())
                    .isInstanceOf(AssertionError.class);
        }
    }
}
