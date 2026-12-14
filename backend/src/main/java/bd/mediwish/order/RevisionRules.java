package bd.mediwish.order;

import bd.mediwish.auth.InvalidRequestException;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Ticket 39 support-agreed Order revision as pure functions (implementation plan D3, D5, D6, D9, D12). The service
 * reads the inputs under the Order row lock and writes the answer; nothing here reads or writes. Totals come only from
 * the accepted line values (FR-PRICE-07): there is no catalog or price input. A revision only lowers quantities (0
 * removes a line), never leaves the Order empty and never changes the fee.
 */
final class RevisionRules {
    /** {@code orders.revision_number} at the cap: 1 is as placed, so 21 means 20 revisions (D12). */
    private static final int CAP = 21;

    private RevisionRules() {}

    /** One Order line as it stands: accepted unit values, current quantity and the placement review flag. */
    record CurrentLine(int line, int quantity, BigDecimal unitPrice, BigDecimal unitSaving, boolean requiresReview) {
        @Override
        public String toString() {
            return "CurrentLine";
        }
    }

    /** One requested change: the line number and its new quantity. */
    record Change(int line, int quantity) {
        @Override
        public String toString() {
            return "Change";
        }
    }

    /** One line of the full snapshot a revision stores. */
    record RevisedLine(int line, int previousQuantity, int quantity, BigDecimal lineTotal) {
        @Override
        public String toString() {
            return "RevisedLine";
        }
    }

    /** The new figures; {@code material} is true when a flagged line changed (D9). The text form is a count only. */
    record Revised(List<RevisedLine> lines, BigDecimal items, BigDecimal saving, BigDecimal fee, BigDecimal total,
                   boolean material) {
        @Override
        public String toString() {
            return "Revised[lines=" + lines.size() + "]";
        }
    }

    /** D12: an Order holds at most 20 revisions. */
    static boolean capReached(int revisionNumber) {
        return revisionNumber >= CAP;
    }

    /**
     * D3 step 5: applies {@code changes} to {@code current}. A line not on the Order, a repeated line, a new quantity
     * at or above the current one (an increase, an unchanged line or a line already removed) and a result with every
     * line at zero (D6) are {@link InvalidRequestException}. {@code StaffOrderRequests.revise} already refuses a
     * repeated line before the lock (plan 4.5); the check here is a deliberate guard for direct callers.
     */
    static Revised apply(List<CurrentLine> current, List<Change> changes, BigDecimal fee) {
        Map<Integer, Integer> wanted = new HashMap<>();
        for (Change change : changes) {
            if (wanted.put(change.line(), change.quantity()) != null) throw new InvalidRequestException();
        }
        boolean material = false;
        int known = 0;
        BigDecimal items = BigDecimal.ZERO;
        BigDecimal saving = BigDecimal.ZERO;
        boolean anyLeft = false;
        List<RevisedLine> lines = new ArrayList<>(current.size());
        for (CurrentLine line : current) {
            Integer quantity = wanted.get(line.line());
            if (quantity == null) {
                quantity = line.quantity();
            } else {
                known++;
                if (quantity >= line.quantity()) throw new InvalidRequestException();
                material |= line.requiresReview();
            }
            anyLeft |= quantity > 0;
            BigDecimal lineTotal = line.unitPrice().multiply(BigDecimal.valueOf(quantity));
            items = items.add(lineTotal);
            saving = saving.add(line.unitSaving().multiply(BigDecimal.valueOf(quantity)));
            lines.add(new RevisedLine(line.line(), line.quantity(), quantity, lineTotal));
        }
        if (known != wanted.size() || !anyLeft) throw new InvalidRequestException();
        return new Revised(List.copyOf(lines), items, saving, fee, items.add(fee), material);
    }
}
