package bd.mediwish.payment;

import bd.mediwish.catalog.CatalogRequests;
import bd.mediwish.catalog.InvalidCatalogException;
import bd.mediwish.order.TrackingNumbers;
import tools.jackson.databind.JsonNode;

import java.math.BigDecimal;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Strict parsing of an initiation body (impl 4.3): exactly {@code trackingNumber}, {@code attemptKey} and
 * {@code expectedAmount}, all strings. The Tracking Number is normalized as Ticket 30 D7; the amount has the format of
 * placement's {@code expectedTotal}. Every failure is a {@code 400 INVALID_REQUEST} that echoes nothing.
 */
final class PaymentRequests {
    private static final Set<String> KEYS = Set.of("trackingNumber", "attemptKey", "expectedAmount");
    private static final Pattern AMOUNT = Pattern.compile("[0-9]{1,11}\\.[0-9]{2}");

    private PaymentRequests() {}

    static StartPayment parse(JsonNode body) {
        CatalogRequests.object(body, KEYS);
        String trackingNumber = TrackingNumbers.normalize(CatalogRequests.string(body, "trackingNumber", true));
        var attemptKey = CatalogRequests.uuid(CatalogRequests.string(body, "attemptKey", true));
        String amount = CatalogRequests.string(body, "expectedAmount", true);
        if (!AMOUNT.matcher(amount).matches()) throw new InvalidCatalogException("expectedAmount");
        return new StartPayment(trackingNumber, attemptKey, new BigDecimal(amount));
    }
}
