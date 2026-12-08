package bd.mediwish.order;

import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.Instant;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Ticket 25 U-B12: only a newly created guest Order's answer may hold the password, and never in toString. */
class PlacementOutcomeTest {
    private static final PlacementOutcome.OrderSummary ORDER = new PlacementOutcome.OrderSummary("MW-7K3Q-92XD",
            Instant.parse("2026-12-06T09:15:30.123456Z"), new BigDecimal("189.00"), new BigDecimal("6.00"),
            new BigDecimal("17.25"), new BigDecimal("206.25"), "PLACED", PaymentMethod.COD);

    // U-B12
    @Test
    void onlyAGuestCreationCarriesThePassword() {
        var guest = PlacementOutcome.createdForGuest(ORDER, "H4F7-PQ2M-X9QZ");
        assertThat(guest.guestPassword()).isEqualTo("H4F7-PQ2M-X9QZ");
        assertThat(guest.replayed()).isFalse();
        assertThat(guest.toString()).doesNotContain("H4F7", "MW-7K3Q");

        assertThat(PlacementOutcome.created(ORDER).guestPassword()).isNull();
        var replay = PlacementOutcome.replayed(ORDER);
        assertThat(replay.guestPassword()).isNull();
        assertThat(replay.replayed()).isTrue();
        assertThatThrownBy(() -> new PlacementOutcome(ORDER, true, "H4F7-PQ2M-X9QZ"))
                .isInstanceOf(IllegalArgumentException.class).hasMessageNotContaining("H4F7");
        assertThatThrownBy(() -> PlacementOutcome.createdForGuest(ORDER, null)).isInstanceOf(IllegalArgumentException.class);
    }
}
