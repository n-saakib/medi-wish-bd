package bd.mediwish.catalog;

import java.util.List;

/**
 * The cells of one import file, format-neutral. Row 0 is the header. {@code rowNumbers} holds the sheet row
 * number of each row (the header is normally 1), so skipped blank rows do not shift reported row numbers.
 */
record ImportSheet(List<List<Cell>> rows, List<Integer> rowNumbers) {
    ImportSheet {
        rows = List.copyOf(rows);
        rowNumbers = List.copyOf(rowNumbers);
        if (rows.size() != rowNumbers.size()) throw new IllegalArgumentException("rowNumbers");
    }

    /** One cell: its text (null when missing), whether it holds a formula, and whether it is an error cell. */
    record Cell(String text, boolean formula, boolean error) {
        static final Cell MISSING = new Cell(null, false, false);
        static final Cell FORMULA = new Cell(null, true, false);
        static final Cell ERROR = new Cell(null, false, true);

        static Cell text(String text) { return new Cell(text, false, false); }

        boolean blank() { return !formula && !error && (text == null || text.isBlank()); }
    }
}
