package bd.mediwish.order;

import bd.mediwish.address.AddressFields;
import bd.mediwish.catalog.PublicCartRequests;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;

/**
 * A parsed placement body: exactly one of {@code savedAddressId} (account only) and a normalized {@code address}, the
 * total the shopper reviewed at scale 2 and the chosen payment method (Ticket 27). {@code toString} leaves out the
 * address.
 */
record CheckoutRequest(UUID placementId, List<PublicCartRequests.Line> lines, UUID savedAddressId, AddressFields address,
                       BigDecimal expectedTotal, PaymentMethod paymentMethod) {

    /** Who places: a guest (scope = binding cookie hash) or a signed-in account (scope = User id). */
    enum Mode { GUEST, ACCOUNT }

    @Override
    public String toString() {
        return "CheckoutRequest[placementId=" + placementId + ", lines=" + lines.size() + ", savedAddress="
                + (savedAddressId != null) + ", paymentMethod=" + paymentMethod + "]";
    }
}
