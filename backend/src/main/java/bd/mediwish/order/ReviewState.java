package bd.mediwish.order;

/**
 * Ticket 37 Manual Order Review state, derived only from recorded decisions and the Order's own placement line
 * snapshot, never from the current catalog and never stored on {@code orders}. A flagged line alone never yields
 * {@link #APPROVED}. Ticket 39 owns contents revisions (an approval of an older revision no longer counts); Ticket 40
 * must call {@link #permitsDispatch()} under the Order's row lock before entering {@code OutForDelivery}.
 */
public enum ReviewState {
    NOT_REQUIRED,
    PENDING,
    APPROVED,
    REJECTED;

    /**
     * {@code flagged}: a line's placement snapshot requires validation; {@code rejected}: a rejection is recorded;
     * {@code approvedCurrent}: an approval is recorded for the Order's current contents revision.
     */
    static ReviewState of(boolean flagged, boolean rejected, boolean approvedCurrent) {
        if (!flagged) return NOT_REQUIRED;
        if (rejected) return REJECTED;
        return approvedCurrent ? APPROVED : PENDING;
    }

    /**
     * Whether review lets the Order be dispatched: only when no review is required or the current contents are
     * approved.
     */
    public boolean permitsDispatch() {
        return this == NOT_REQUIRED || this == APPROVED;
    }
}
