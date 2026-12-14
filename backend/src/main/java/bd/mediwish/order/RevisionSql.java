package bd.mediwish.order;

/**
 * Ticket 39 D8: the SQL fragments that make a reader show an Order's current figures. {@code orders.revision_number}
 * names the latest revision (1 = as placed); its totals and per-line quantities are in {@code order_revisions} and
 * {@code order_revision_lines}, and an unrevised Order has neither row, so every figure falls back to the accepted
 * column. The aliases {@code rev}, {@code revl} and {@code ol} never clash with the {@code r} (order_reviews) and
 * {@code l} (order_lines) of the review sub-selects in the same statements. The fragments are fixed text, never input.
 */
final class RevisionSql {
    /** Joins the latest revision of the Order aliased {@code o}. */
    static final String REVISION_JOIN =
            "LEFT JOIN order_revisions rev ON rev.order_id = o.id AND rev.revision_number = o.revision_number";
    static final String ITEMS = "COALESCE(rev.items_total, o.items_total)";
    static final String SAVING = "COALESCE(rev.saving_total, o.saving_total)";
    /** The payable total (FR-PRICE-07): items plus the accepted delivery fee. */
    static final String PAYABLE = "COALESCE(rev.total, o.original_total)";
    /** For {@code order_lines ol JOIN orders o}: the latest revision's snapshot of the line. */
    static final String LINE_JOIN = "JOIN orders o ON o.id = ol.order_id LEFT JOIN order_revision_lines revl "
            + "ON revl.order_id = ol.order_id AND revl.revision_number = o.revision_number "
            + "AND revl.line_number = ol.line_number";
    static final String QUANTITY = "COALESCE(revl.quantity, ol.quantity)";
    static final String LINE_TOTAL = "COALESCE(revl.line_total, ol.line_total)";

    private RevisionSql() {}
}
