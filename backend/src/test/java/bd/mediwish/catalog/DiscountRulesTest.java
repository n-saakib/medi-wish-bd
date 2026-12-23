package bd.mediwish.catalog;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.MethodSource;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Stream;
import org.junit.jupiter.params.provider.Arguments;
import static org.assertj.core.api.Assertions.*;

class DiscountRulesTest {
    private static final LocalDate TODAY = LocalDate.of(2026, 10, 9);
    private static Discount discount(LocalDate startsOn, LocalDate endsOn) {
        return new Discount(UUID.randomUUID(), DiscountTargetType.PRODUCT, UUID.randomUUID(),
                DiscountKind.PERCENTAGE, new BigDecimal("10.00"), startsOn, endsOn, null, Instant.EPOCH);
    }
    @Test void createRequiresTodayOrLaterAndAnInclusiveValidEnd() {
        assertThatThrownBy(() -> DiscountRules.create(DiscountKind.PERCENTAGE, BigDecimal.TEN,
                TODAY.minusDays(1), null, TODAY)).isInstanceOf(InvalidCatalogException.class);
        DiscountRules.create(DiscountKind.PERCENTAGE, BigDecimal.TEN, TODAY, TODAY, TODAY);
        assertThatThrownBy(() -> DiscountRules.create(DiscountKind.PERCENTAGE, BigDecimal.TEN,
                TODAY, TODAY.minusDays(1), TODAY)).isInstanceOf(InvalidCatalogException.class);
    }
    @Test void startedDiscountKeepsItsStartAndEndedDiscountCannotChange() {
        var running = discount(TODAY.minusDays(1), null);
        assertThatThrownBy(() -> DiscountRules.update(running, DiscountKind.PERCENTAGE, BigDecimal.TEN,
                TODAY, null, TODAY)).isInstanceOf(InvalidCatalogException.class);
        var ended = discount(TODAY.minusDays(2), TODAY.minusDays(1));
        assertThatThrownBy(() -> DiscountRules.update(ended, DiscountKind.PERCENTAGE, BigDecimal.TEN,
                ended.startsOn(), null, TODAY)).isInstanceOf(DiscountEndedException.class);
        assertThatCode(() -> DiscountRules.update(running, DiscountKind.PERCENTAGE, BigDecimal.TEN,
                running.startsOn(), TODAY, TODAY)).as("running end moved to today").doesNotThrowAnyException();
        // A scheduled Discount's start may move, but not into the past; a new end may not erase history.
        var scheduled = discount(TODAY.plusDays(1), null);
        assertThatThrownBy(() -> DiscountRules.update(scheduled, DiscountKind.PERCENTAGE, BigDecimal.TEN,
                TODAY.minusDays(1), null, TODAY)).as("scheduled start moved to yesterday")
                .isInstanceOf(InvalidCatalogException.class);
        assertThatCode(() -> DiscountRules.update(scheduled, DiscountKind.PERCENTAGE, BigDecimal.TEN,
                TODAY, null, TODAY)).as("scheduled start moved to today").doesNotThrowAnyException();
        assertThatThrownBy(() -> DiscountRules.update(running, DiscountKind.PERCENTAGE, BigDecimal.TEN,
                running.startsOn(), TODAY.minusDays(1), TODAY)).as("running end moved to yesterday")
                .isInstanceOfSatisfying(InvalidCatalogException.class,
                        error -> assertThat(error.field()).isEqualTo("dates"));
        assertThatThrownBy(() -> DiscountRules.update(scheduled, DiscountKind.PERCENTAGE, BigDecimal.TEN,
                scheduled.startsOn(), TODAY, TODAY)).as("scheduled end before its start")
                .isInstanceOfSatisfying(InvalidCatalogException.class,
                        error -> assertThat(error.field()).isEqualTo("dates"));
    }
    @Test void flatAmountMustBeStrictlyBelowTheCurrentSellingPrice() {
        assertThat(DiscountRules.exceedsPrice(DiscountKind.FLAT, BigDecimal.TEN, Money.parse("10"))).isTrue();
        assertThat(DiscountRules.exceedsPrice(DiscountKind.FLAT, BigDecimal.TEN, Money.parse("10.01"))).isFalse();
        assertThat(DiscountRules.exceedsPrice(DiscountKind.PERCENTAGE, BigDecimal.TEN, Money.parse("10"))).isFalse();
        assertThat(DiscountRules.exceedsPrice(DiscountKind.FLAT, BigDecimal.TEN, null)).isFalse();
    }
    @ParameterizedTest(name = "{0} percent accepted: {1}") @CsvSource({"0,false", "100,false", "1,true", "99,true"})
    void aPercentageMustBeFrom1To99(int value, boolean accepted) {
        if (accepted)
            assertThatCode(() -> DiscountRules.value(DiscountKind.PERCENTAGE, BigDecimal.valueOf(value)))
                    .doesNotThrowAnyException();
        else
            assertThatThrownBy(() -> DiscountRules.value(DiscountKind.PERCENTAGE, BigDecimal.valueOf(value)))
                    .isInstanceOf(InvalidCatalogException.class);
    }
    @ParameterizedTest
    @CsvSource({
            "2026-10-09T17:59:59.999999Z, 2026-10-09",
            "2026-10-09T18:00:00Z, 2026-10-10",
            "2026-12-31T17:59:59.999999Z, 2026-12-31",
            "2026-12-31T18:00:00Z, 2027-01-01"
    })
    void todayUsesDhakaMidnightRegardlessOfTheClocksOwnZone(String instant, String expected) {
        var calendar = new DiscountCalendar(Clock.fixed(Instant.parse(instant), ZoneOffset.UTC));
        assertThat(calendar.today()).isEqualTo(LocalDate.parse(expected));
    }

    private static final UUID ACTOR = UUID.fromString("7f0b4d55-9a51-4f3b-8c0c-1b2f0c3d4e5f");
    private static final Instant ENDED_BY_HAND = Instant.parse("2026-10-09T01:02:03Z");

    /** Derived history: the Dhaka start, then an end by hand (actor) or after the inclusive last day (no actor). */
    static Stream<Arguments> discountHistories() {
        var endedByHand = discount(TODAY, null);
        endedByHand.end(ACTOR, ENDED_BY_HAND);
        var endedBeforeStarting = discount(TODAY, null);
        endedBeforeStarting.end(null, Instant.parse("2026-10-08T17:59:59Z"));
        var startOfToday = Instant.parse("2026-10-08T18:00:00Z");
        return Stream.of(
                Arguments.of("running since today", discount(TODAY, null), List.of(
                        entry(startOfToday, null, ProductChangeType.DISCOUNT_STARTED))),
                Arguments.of("ended by hand", endedByHand, List.of(
                        entry(startOfToday, null, ProductChangeType.DISCOUNT_STARTED),
                        entry(ENDED_BY_HAND, "synthetic.admin", ProductChangeType.DISCOUNT_ENDED))),
                Arguments.of("last day yesterday", discount(TODAY.minusDays(3), TODAY.minusDays(1)), List.of(
                        entry(Instant.parse("2026-10-05T18:00:00Z"), null, ProductChangeType.DISCOUNT_STARTED),
                        entry(startOfToday, null, ProductChangeType.DISCOUNT_ENDED))),
                Arguments.of("ended before it started", endedBeforeStarting, List.of()),
                Arguments.of("starting tomorrow", discount(TODAY.plusDays(1), null), List.of()));
    }
    private static ProductHistory entry(Instant at, String actor, ProductChangeType type) {
        return new ProductHistory(at, actor, type, null, null, null, null, null, null,
                new HistoryDiscount(DiscountTargetType.PRODUCT, DiscountKind.PERCENTAGE, "10"));
    }
    @ParameterizedTest(name = "{0}") @MethodSource("discountHistories")
    void theHistoryHoldsTheStartAndTheEndOnlyOnceTheyHappened(String row, Discount discount,
            List<ProductHistory> entries) {
        assertThat(DiscountHistory.entries(List.of(discount), Map.of(ACTOR, "synthetic.admin"), TODAY))
                .containsExactlyElementsOf(entries);
    }
}
