package bd.mediwish.cart;

import bd.mediwish.catalog.CatalogRequests;
import bd.mediwish.catalog.InvalidCatalogException;
import bd.mediwish.catalog.PublicCartRequests;
import tools.jackson.databind.JsonNode;

import java.util.List;
import java.util.Set;
import java.util.UUID;

/**
 * Strict account cart bodies and path ids, with the guest quote's line rules (Ticket 23). Every failure is an
 * InvalidCatalogException ({@code 400 INVALID_REQUEST}, nothing echoed); a client price, name or user id is refused.
 */
final class AccountCartRequests {
    private AccountCartRequests() {}

    /** A merge request: the guest selection's identity and its 1–50 lines in guest order. */
    record MergeRequest(UUID mergeId, List<PublicCartRequests.Line> lines) {}

    /** A {@code {productId}} path segment: a UUID in either case. */
    static UUID productId(String raw) {
        return CatalogRequests.uuid(raw);
    }

    /** {@code PUT …/lines/{productId}}: an object with only {@code quantity}, an integral JSON number 1–99. */
    static int quantity(JsonNode body) {
        CatalogRequests.object(body, Set.of("quantity"));
        return PublicCartRequests.quantity(body);
    }

    /** {@code POST …/merges}: only {@code mergeId} (a UUID string) and {@code lines} (1–50 guest quote lines). */
    static MergeRequest merge(JsonNode body) {
        CatalogRequests.object(body, Set.of("mergeId", "lines"));
        UUID mergeId = CatalogRequests.uuid(CatalogRequests.string(body, "mergeId", true));
        List<PublicCartRequests.Line> lines = PublicCartRequests.lines(body.get("lines"));
        if (lines.isEmpty()) throw new InvalidCatalogException("lines");
        return new MergeRequest(mergeId, lines);
    }
}
