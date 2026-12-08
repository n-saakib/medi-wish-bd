package bd.mediwish.order;

import bd.mediwish.address.AddressFields;
import bd.mediwish.catalog.PublicCartRequests;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;

/**
 * The fingerprint of a normalized placement request (E4): SHA-256 hex of a versioned canonical string of the mode,
 * payment method, expected total, the lines in request order and the saved address id or the four address fields,
 * each length-prefixed, then the guest checkout email only when one was given (Ticket 32), so a stored fingerprint of a
 * placement without an email still matches. The scope is not part of it; equal fingerprints under one placement id are
 * a replay. The method is written where Ticket 25 wrote the constant {@code COD}, so a COD fingerprint is unchanged
 * (Ticket 27 D2).
 */
final class PlacementFingerprint {
    private PlacementFingerprint() {}

    static String of(CheckoutRequest.Mode mode, CheckoutRequest request) {
        var canonical = new StringBuilder("v1|").append(mode).append('|').append(request.paymentMethod()).append('|')
                .append(request.expectedTotal().setScale(2).toPlainString()).append("|lines=").append(request.lines().size());
        for (PublicCartRequests.Line line : request.lines()) {
            canonical.append('|').append(line.productId()).append('x').append(line.quantity());
        }
        if (request.savedAddressId() != null) {
            canonical.append("|saved:").append(request.savedAddressId());
        } else {
            AddressFields address = request.address();
            canonical.append("|manual");
            for (String field : new String[] {address.recipientName(), address.mobile(), address.addressLine(),
                    address.city()}) {
                canonical.append('|').append(field.length()).append(':').append(field);
            }
        }
        if (request.email() != null) {
            canonical.append("|email:").append(request.email().length()).append(':').append(request.email());
        }
        return sha256(canonical.toString());
    }

    /** Lower-case SHA-256 hex of the UTF-8 bytes. */
    static String sha256(String value) {
        try {
            return HexFormat.of().formatHex(
                    MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }
}
