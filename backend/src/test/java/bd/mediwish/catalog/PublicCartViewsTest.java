package bd.mediwish.catalog;

import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** Exact cart line and summary money (Ticket 23 U-B11 to U-B14). */
class PublicCartViewsTest {
    private static final LocalDate TODAY = LocalDate.of(2026, 12, 4);

    // U-B11, U-B12, U-B22: the unit amounts times the quantity; the card's "0.00" texts are never used.
    @Test
    void lineMoneyIsTheRoundedUnitAmountTimesTheQuantity() {
        var cheapest = PublicCartViews.line(request(99), card(), price("0.01", "0.01", "0.00"));
        assertThat(cheapest.lineTotal()).isEqualTo("0.99");
        assertThat(cheapest.lineSaving()).isEqualTo("0.00");

        var dearest = PublicCartViews.line(request(99), card(), price("9999999.99", "9999999.99", "0.00"));
        assertThat(dearest.lineTotal()).isEqualTo("989999999.01");

        var discounted = PublicCartViews.line(request(7), card(), price("120.00", "108.00", "12.00"));
        assertThat(discounted.lineTotal()).isEqualTo("756.00");
        assertThat(discounted.lineSaving()).isEqualTo("84.00");

        // 33.33 less 10 % rounds to a unit saving of 3.33; it is multiplied, never recomputed on the line total
        var rounded = PublicCartViews.line(request(3), card(), price("33.33", "30.00", "3.33"));
        assertThat(rounded.lineTotal()).isEqualTo("90.00");
        assertThat(rounded.lineSaving()).isEqualTo("9.99");
    }

    // U-B13
    @Test
    void theSummaryMayExceedTheSevenDigitMoneyLimit() {
        var lines = new ArrayList<PublicCartLine>();
        for (int i = 0; i < PublicCartRequests.MAX_LINES; i++) {
            lines.add(PublicCartViews.line(request(UUID.randomUUID(), 99), card(),
                    price("9999999.99", "9999999.99", "0.00")));
        }

        var summary = PublicCartViews.summary(lines);

        assertThat(summary.items()).isEqualTo("49499999950.50");
        assertThat(summary.saving()).isEqualTo("0.00");
        assertThat(summary.availableLines()).isEqualTo(50);
        assertThat(summary.unavailableLines()).isZero();
    }

    // U-B14
    @Test
    void theSummarySumsAvailableLinesOnlyAndAnEmptyCartIsZero() {
        var lines = List.of(PublicCartViews.line(request(2), card(), price("120.00", "108.00", "12.00")),
                PublicCartViews.unavailable(request(UUID.randomUUID(), 5)),
                PublicCartViews.line(request(UUID.randomUUID(), 3), card(), price("33.33", "30.00", "3.33")));

        assertThat(PublicCartViews.summary(lines)).isEqualTo(new PublicCartSummary("306.00", "33.99", 2, 1));
        assertThat(PublicCartViews.summary(List.of())).isEqualTo(new PublicCartSummary("0.00", "0.00", 0, 0));
        assertThat(PublicCartViews.summary(List.of(PublicCartViews.unavailable(request(1)))))
                .isEqualTo(new PublicCartSummary("0.00", "0.00", 0, 1));
    }

    private static PublicCartRequests.Line request(int quantity) {
        return request(UUID.fromString("6f0c1f0e-3d0b-4c58-9d3a-0d7a2f6f5a11"), quantity);
    }

    private static PublicCartRequests.Line request(UUID id, int quantity) {
        return new PublicCartRequests.Line(id, quantity);
    }

    private static PublicProductCard card() {
        return new PublicProductCard(UUID.randomUUID(), "Synthetic", null, "Strip of 10", null,
                new PublicPriceView("0.00", null, "0.00", "0.00", null));
    }

    private static EffectivePrice price(String selling, String price, String saving) {
        return new EffectivePrice(UUID.randomUUID(), Money.parse(selling), null, Money.parse(price),
                new BigDecimal(saving), null, null, null, null, TODAY);
    }
}
