package bd.mediwish.order;

import java.math.BigDecimal;
import java.time.Instant;

/**
 * The answer to a placement: the Order summary, whether it was a replay and, only for a newly created guest Order, the
 * once-only guest password and whether that password can be emailed now ({@code passwordEmail}, Ticket 32 D5b: the
 * option was on at placement and a checkout email was stored). The factories are the only classification of which
 * answers may hold the secret; {@code toString} never shows it.
 */
record PlacementOutcome(OrderSummary order, boolean replayed, String guestPassword, boolean passwordEmail) {

    /**
     * What a placement answer shows of an Order; every amount at scale 2. {@code status} and {@code paymentMethod} are
     * the stored values (Ticket 38 D18), so a replay after a cancellation shows {@code CANCELLED}.
     */
    record OrderSummary(String trackingNumber, String status, String paymentMethod, Instant placedAt, BigDecimal items,
                        BigDecimal saving, BigDecimal deliveryFee, BigDecimal total) {}

    PlacementOutcome {
        if (guestPassword != null && replayed) throw new IllegalArgumentException("A replay never holds a password");
        if (passwordEmail && guestPassword == null) {
            throw new IllegalArgumentException("Only a new guest Order offers the password email");
        }
    }

    static PlacementOutcome created(OrderSummary order) {
        return new PlacementOutcome(order, false, null, false);
    }

    static PlacementOutcome createdForGuest(OrderSummary order, String guestPassword, boolean passwordEmail) {
        if (guestPassword == null) throw new IllegalArgumentException("A new guest Order has a password");
        return new PlacementOutcome(order, false, guestPassword, passwordEmail);
    }

    static PlacementOutcome replayed(OrderSummary order) {
        return new PlacementOutcome(order, true, null, false);
    }

    @Override
    public String toString() {
        return "PlacementOutcome[replayed=" + replayed + "]";
    }
}
