package bd.mediwish.order;

import java.util.UUID;

/** Ticket 45 answer of a regeneration command (contract section 4); keys in contract order. */
final class GuestPasswordViews {
    private GuestPasswordViews() {}

    /**
     * {@code credentialVersion} is the Order's version after the command; {@code password} is the display form only in
     * the one fresh {@code VERIFIED} answer, otherwise {@code null}. The text form never carries it.
     */
    record Result(UUID commandId, String outcome, String recordedAt, int credentialVersion, String password,
                  boolean replayed) {
        @Override
        public String toString() {
            return "Result[commandId=" + commandId + ", outcome=" + outcome + ", credentialVersion=" + credentialVersion
                    + ", replayed=" + replayed + "]";
        }
    }
}
