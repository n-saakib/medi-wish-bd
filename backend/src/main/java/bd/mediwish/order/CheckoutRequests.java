package bd.mediwish.order;

import bd.mediwish.address.AddressFields;
import bd.mediwish.address.AddressRules;
import bd.mediwish.catalog.CatalogRequests;
import bd.mediwish.catalog.InvalidCatalogException;
import bd.mediwish.catalog.PublicCartRequests;
import tools.jackson.databind.JsonNode;

import java.math.BigDecimal;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * Strict parsing of a placement body (Ticket 25 contract 4.2). Every failure is a {@code 400} without echo:
 * {@link InvalidCatalogException} for the shape, {@code InvalidAddressException} from {@link AddressRules#validate}.
 */
final class CheckoutRequests {
    private static final Set<String> KEYS =
            Set.of("placementId", "paymentMethod", "lines", "address", "savedAddressId", "expectedTotal");
    private static final Set<String> ADDRESS_KEYS = Set.of("recipientName", "mobile", "addressLine", "city");
    private static final Pattern TOTAL = Pattern.compile("[0-9]{1,11}\\.[0-9]{2}");

    private CheckoutRequests() {}

    static CheckoutRequest parse(CheckoutRequest.Mode mode, JsonNode body) {
        CatalogRequests.object(body, KEYS);
        UUID placementId = CatalogRequests.uuid(CatalogRequests.string(body, "placementId", true));
        PaymentMethod paymentMethod = paymentMethod(CatalogRequests.string(body, "paymentMethod", true));
        var lines = PublicCartRequests.lines(body.get("lines"));
        if (lines.isEmpty()) throw new InvalidCatalogException("lines");
        String total = CatalogRequests.string(body, "expectedTotal", true);
        if (!TOTAL.matcher(total).matches()) throw new InvalidCatalogException("expectedTotal");

        boolean saved = body.has("savedAddressId");
        if (saved == body.has("address") || (saved && mode == CheckoutRequest.Mode.GUEST)) {
            throw new InvalidCatalogException("address");
        }
        UUID savedAddressId = saved ? CatalogRequests.uuid(CatalogRequests.string(body, "savedAddressId", true)) : null;
        AddressFields address = saved ? null : address(body.get("address"));
        return new CheckoutRequest(placementId, lines, savedAddressId, address, new BigDecimal(total), paymentMethod);
    }

    /** Exactly {@code COD} or {@code ONLINE}; any other spelling, including lower case, is refused. */
    private static PaymentMethod paymentMethod(String raw) {
        for (PaymentMethod method : PaymentMethod.values()) if (method.name().equals(raw)) return method;
        throw new InvalidCatalogException("paymentMethod");
    }

    /** The four delivery fields, normalized as the address book does; a {@code label} key is refused. */
    private static AddressFields address(JsonNode address) {
        CatalogRequests.object(address, ADDRESS_KEYS);
        return AddressRules.validate(new AddressFields(null, CatalogRequests.string(address, "recipientName", false),
                CatalogRequests.string(address, "mobile", false), CatalogRequests.string(address, "addressLine", false),
                CatalogRequests.string(address, "city", false)));
    }
}
