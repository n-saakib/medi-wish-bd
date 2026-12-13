package bd.mediwish.order;

import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;

import static bd.mediwish.order.CodCollectionRules.Outcome.INVALID;
import static bd.mediwish.order.CodCollectionRules.Outcome.OK;
import static bd.mediwish.order.CodCollectionRules.Outcome.STALE;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 42 U-B1: the pure COD collection rules (implementation plan D3–D7, D12, OD3, OD5): record only on a Delivered
 * Order with no active collection at the expected version, void only while one is active, the time bounds against the
 * floored pickup minute and {@code now}, the note rule against the payable total, and the derived payment figures.
 */
class CodCollectionRulesTest {
    private static final BigDecimal PAYABLE = new BigDecimal("316.00");
    private static final Instant PICKUP = Instant.parse("2026-12-10T04:05:42.123456Z");
    private static final Instant FLOOR = Instant.parse("2026-12-10T04:05:00Z");
    private static final Instant NOW = Instant.parse("2026-12-10T08:15:30.000001Z");

    @Test
    void onlyADeliveredOrderWithNoActiveCollectionAtTheExpectedVersionMayRecord() {
        for (String status : List.of("PLACED", "CONFIRMED", "READY_FOR_DELIVERY", "OUT_FOR_DELIVERY", "DELIVERED",
                "FAILED_DELIVERY", "RETURNED", "CANCELLED")) {
            var expected = status.equals("DELIVERED") ? OK : STALE;
            assertThat(CodCollectionRules.record(status, 12, 12, false)).as(status).isEqualTo(expected);
            assertThat(CodCollectionRules.record(status, 12, 12, true)).as(status).isEqualTo(STALE);
            assertThat(CodCollectionRules.record(status, 12, 11, false)).as(status).isEqualTo(STALE);
            assertThat(CodCollectionRules.record(status, 12, 13, false)).as(status).isEqualTo(STALE);
        }
    }

    @Test
    void onlyAnActiveCollectionAtTheExpectedVersionMayBeVoided() {
        assertThat(CodCollectionRules.voidable(13, 13, true)).isEqualTo(OK);
        assertThat(CodCollectionRules.voidable(13, 13, false)).isEqualTo(STALE);
        assertThat(CodCollectionRules.voidable(13, 12, true)).isEqualTo(STALE);
        assertThat(CodCollectionRules.voidable(13, 14, true)).isEqualTo(STALE);
    }

    @Test
    void theCollectionTimeLiesBetweenThePickupMinuteAndNowInclusive() {
        assertThat(CodCollectionRules.timeAllowed(FLOOR, PICKUP, NOW)).isEqualTo(OK);
        assertThat(CodCollectionRules.timeAllowed(PICKUP, PICKUP, NOW)).isEqualTo(OK);
        assertThat(CodCollectionRules.timeAllowed(NOW, PICKUP, NOW)).isEqualTo(OK);
        assertThat(CodCollectionRules.timeAllowed(FLOOR.minusNanos(1_000), PICKUP, NOW)).isEqualTo(INVALID);
        assertThat(CodCollectionRules.timeAllowed(NOW.plusNanos(1_000), PICKUP, NOW)).isEqualTo(INVALID);
        assertThat(CodCollectionRules.timeAllowed(FLOOR, null, NOW)).isEqualTo(INVALID);
    }

    @Test
    void aNoteIsRequiredOnlyWhenTheAmountDiffersFromThePayableTotal() {
        assertThat(CodCollectionRules.noteAllowed(new BigDecimal("316.00"), PAYABLE, null)).isEqualTo(OK);
        assertThat(CodCollectionRules.noteAllowed(new BigDecimal("316"), PAYABLE, null)).isEqualTo(OK);
        assertThat(CodCollectionRules.noteAllowed(new BigDecimal("316.00"), PAYABLE, "Exact cash")).isEqualTo(OK);
        assertThat(CodCollectionRules.noteAllowed(new BigDecimal("300.00"), PAYABLE, null)).isEqualTo(INVALID);
        assertThat(CodCollectionRules.noteAllowed(new BigDecimal("3160.00"), PAYABLE, null)).isEqualTo(INVALID);
        assertThat(CodCollectionRules.noteAllowed(new BigDecimal("316.01"), PAYABLE, null)).isEqualTo(INVALID);
        assertThat(CodCollectionRules.noteAllowed(new BigDecimal("300.00"), PAYABLE, "Short by 16")).isEqualTo(OK);
    }

    @Test
    void theFiguresComeFromThePayableTotalAndTheActiveAmountAtScaleTwo() {
        assertThat(CodCollectionRules.figures(PAYABLE, null)).isEqualTo(
                new CodCollectionRules.Figures("NOT_COLLECTED", new BigDecimal("0.00"), new BigDecimal("0.00")));
        assertThat(CodCollectionRules.figures(PAYABLE, new BigDecimal("316.00"))).isEqualTo(
                new CodCollectionRules.Figures("COLLECTED", new BigDecimal("316.00"), new BigDecimal("0.00")));
        assertThat(CodCollectionRules.figures(PAYABLE, new BigDecimal("300.00"))).isEqualTo(
                new CodCollectionRules.Figures("COLLECTED", new BigDecimal("300.00"), new BigDecimal("0.00")));
        assertThat(CodCollectionRules.figures(PAYABLE, new BigDecimal("3160.00"))).isEqualTo(
                new CodCollectionRules.Figures("COLLECTED", new BigDecimal("3160.00"), new BigDecimal("2844.00")));
        assertThat(CodCollectionRules.figures(new BigDecimal("316"), new BigDecimal("316.5")).excess())
                .isEqualTo(new BigDecimal("0.50"));

        // Property over a sweep: 0 <= excess <= collected, and excess is 0 whenever collected <= payable.
        for (long cents = 1; cents <= 100_000; cents += 97) {
            var collected = BigDecimal.valueOf(cents, 2);
            var figures = CodCollectionRules.figures(PAYABLE, collected);
            assertThat(figures.collected().scale()).isEqualTo(2);
            assertThat(figures.excess().scale()).isEqualTo(2);
            assertThat(figures.excess().signum()).isGreaterThanOrEqualTo(0);
            assertThat(figures.excess()).isLessThanOrEqualTo(figures.collected());
            if (collected.compareTo(PAYABLE) <= 0) assertThat(figures.excess().signum()).isZero();
            else assertThat(figures.collected().subtract(figures.excess())).isEqualByComparingTo(PAYABLE);
        }
    }

    @Test
    void theFiguresTextFormHoldsTheStateAndNoAmount() {
        var figures = CodCollectionRules.figures(PAYABLE, new BigDecimal("3160.00"));
        assertThat(figures.toString()).isEqualTo("Figures[state=COLLECTED]")
                .doesNotContain("3160", "2844", "316");
        assertThat(CodCollectionRules.figures(PAYABLE, null).toString()).isEqualTo("Figures[state=NOT_COLLECTED]")
                .doesNotContain("0.00");
    }
}
