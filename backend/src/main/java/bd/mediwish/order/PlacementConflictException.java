package bd.mediwish.order;

/**
 * The caller's placement id already belongs to an Order placed with different details. Carries only that Order's
 * Tracking Number (the caller's own, scope-bound), never a password; nothing was written.
 */
public final class PlacementConflictException extends RuntimeException {
    private final String trackingNumber;

    PlacementConflictException(String trackingNumber) {
        this.trackingNumber = trackingNumber;
    }

    public String trackingNumber() {
        return trackingNumber;
    }
}
