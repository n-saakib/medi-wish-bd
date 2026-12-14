package bd.mediwish.order;

import bd.mediwish.auth.InvalidRequestException;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Ticket 39 U-B1 to U-B3: the revision cap, the faults {@link RevisionRules#apply} refuses singly, the totals from the
 * accepted line values only (FR-PRICE-07) and when a change is material to the review.
 */
class RevisionRulesTest {
    private static final BigDecimal FEE = new BigDecimal("17.25");

    // U-B1
    @Test
    void theCapIsReachedAtTwentyOneAndNotBefore() {
        assertThat(RevisionRules.capReached(1)).isFalse();
        assertThat(RevisionRules.capReached(20)).isFalse();
        assertThat(RevisionRules.capReached(21)).isTrue();
    }

    // U-B1
    @Test
    void eachFaultIsRefusedSingly() {
        var current = List.of(line(1, 3, "27.00", "3.00", false), line(2, 0, "10.00", "0.00", false),
                line(3, 2, "5.50", "0.00", false));
        for (var bad : List.of(
                List.of(new RevisionRules.Change(9, 0)),                                    // unknown line
                List.of(new RevisionRules.Change(1, 4)),                                    // an increase
                List.of(new RevisionRules.Change(1, 3)),                                    // unchanged
                List.of(new RevisionRules.Change(2, 0)),                                    // already removed
                List.of(new RevisionRules.Change(1, 2), new RevisionRules.Change(1, 1)),    // repeated line
                List.of(new RevisionRules.Change(1, 0), new RevisionRules.Change(3, 0)))) { // every line at zero
            assertThatThrownBy(() -> RevisionRules.apply(current, bad, FEE)).as(bad.toString())
                    .isInstanceOf(InvalidRequestException.class);
        }
    }

    // U-B1
    @Test
    void reducingRemovingAndMultiLineChangesAreAccepted() {
        var current = List.of(line(1, 3, "27.00", "3.00", false), line(2, 1, "10.00", "0.00", false));
        assertThat(RevisionRules.apply(current, List.of(new RevisionRules.Change(1, 2)), FEE).total())
                .isEqualByComparingTo("81.25");
        assertThat(RevisionRules.apply(current, List.of(new RevisionRules.Change(2, 0)), FEE).total())
                .isEqualByComparingTo("98.25");
        var both = RevisionRules.apply(current, List.of(new RevisionRules.Change(1, 1), new RevisionRules.Change(2, 0)),
                FEE);
        assertThat(both.total()).isEqualByComparingTo("44.25");
        assertThat(both.lines()).extracting(RevisionRules.RevisedLine::quantity).containsExactly(1, 0);
    }

    // U-B2
    @Test
    void totalsComeFromTheAcceptedLineValuesAndTheFeeIsKept() {
        var current = List.of(line(1, 10, "27.00", "3.00", false), line(2, 7, "0.01", "0.00", false),
                line(3, 99, "1.33", "0.33", false));
        var revised = RevisionRules.apply(current, List.of(new RevisionRules.Change(1, 4),
                new RevisionRules.Change(3, 50)), FEE);
        assertThat(revised.items()).isEqualByComparingTo("174.57");
        assertThat(revised.saving()).isEqualByComparingTo("28.50");
        assertThat(revised.fee()).isEqualTo(FEE);
        assertThat(revised.total()).isEqualTo(revised.items().add(FEE));
        assertThat(revised.items().scale()).isEqualTo(2);
        // The snapshot carries every line, changed or not.
        assertThat(revised.lines()).extracting(RevisionRules.RevisedLine::line).containsExactly(1, 2, 3);
        assertThat(revised.lines()).extracting(RevisionRules.RevisedLine::previousQuantity).containsExactly(10, 7, 99);
        assertThat(revised.lines()).extracting(RevisionRules.RevisedLine::quantity).containsExactly(4, 7, 50);
        assertThat(revised.lines().get(1).lineTotal()).isEqualByComparingTo("0.07");
    }

    // U-B2
    @Test
    void anEarlierRemovedLineStaysInTheSnapshotAtZero() {
        var current = List.of(line(1, 0, "27.00", "3.00", false), line(2, 2, "10.00", "0.00", false));
        var revised = RevisionRules.apply(current, List.of(new RevisionRules.Change(2, 1)), FEE);
        assertThat(revised.lines()).hasSize(2);
        assertThat(revised.lines().get(0).quantity()).isZero();
        assertThat(revised.lines().get(0).lineTotal()).isEqualByComparingTo("0");
        assertThat(revised.total()).isEqualByComparingTo("27.25");
    }

    // U-B2: fifty lines, quantities up to ninety-nine
    @Test
    void fiftyLinesAtNinetyNineAreExact() {
        var current = new ArrayList<RevisionRules.CurrentLine>();
        var changes = new ArrayList<RevisionRules.Change>();
        for (int i = 1; i <= 50; i++) {
            current.add(line(i, 99, "0.07", "0.01", false));
            changes.add(new RevisionRules.Change(i, 98));
        }
        var revised = RevisionRules.apply(current, changes, FEE);
        assertThat(revised.items()).isEqualByComparingTo("343.00");
        assertThat(revised.saving()).isEqualByComparingTo("49.00");
        assertThat(revised.total()).isEqualByComparingTo("360.25");
    }

    // U-B3
    @Test
    void aFlaggedChangeIsMaterialAndAnUnflaggedOneIsNot() {
        var current = List.of(line(1, 3, "27.00", "0.00", true), line(2, 3, "10.00", "0.00", false));
        assertThat(RevisionRules.apply(current, List.of(new RevisionRules.Change(1, 2)), FEE).material()).isTrue();
        assertThat(RevisionRules.apply(current, List.of(new RevisionRules.Change(1, 0)), FEE).material()).isTrue();
        assertThat(RevisionRules.apply(current, List.of(new RevisionRules.Change(2, 2)), FEE).material()).isFalse();
        assertThat(RevisionRules.apply(current, List.of(new RevisionRules.Change(2, 0)), FEE).material()).isFalse();
        assertThat(RevisionRules.apply(current, List.of(new RevisionRules.Change(1, 2), new RevisionRules.Change(2, 2)),
                FEE).material()).isTrue();
    }

    // U-B3 (OQ2 default): removing every flagged line is still material
    @Test
    void removingEveryFlaggedLineIsStillMaterial() {
        var current = List.of(line(1, 1, "27.00", "0.00", true), line(2, 1, "10.00", "0.00", false));
        assertThat(RevisionRules.apply(current, List.of(new RevisionRules.Change(1, 0)), FEE).material()).isTrue();
    }

    // U-B3: an untouched flagged line does not make the revision material
    @Test
    void anUntouchedFlaggedLineIsNotMaterial() {
        var current = List.of(line(1, 3, "27.00", "0.00", true), line(2, 3, "10.00", "0.00", false));
        assertThat(RevisionRules.apply(current, List.of(new RevisionRules.Change(2, 1)), FEE).material()).isFalse();
    }

    @Test
    void textFormsHoldCountsOnly() {
        var current = List.of(line(1, 3, "27.00", "0.00", true));
        var revised = RevisionRules.apply(current, List.of(new RevisionRules.Change(1, 1)), FEE);
        assertThat(revised.toString()).isEqualTo("Revised[lines=1]");
        assertThat(current.get(0).toString()).doesNotContain("27", "3");
        assertThat(new RevisionRules.Change(1, 1).toString()).doesNotContain("1");
        assertThat(revised.lines().get(0).toString()).doesNotContain("27", "1");
    }

    private static RevisionRules.CurrentLine line(int line, int quantity, String price, String saving, boolean flagged) {
        return new RevisionRules.CurrentLine(line, quantity, new BigDecimal(price), new BigDecimal(saving), flagged);
    }
}
