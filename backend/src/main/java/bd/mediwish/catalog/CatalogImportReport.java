package bd.mediwish.catalog;

import java.util.List;

/**
 * The preview or apply result of one import file; every count is a number of data rows. {@code derivedCellsIgnored}
 * counts the rows whose derived export cells differ from today's derived values; they are never imported.
 */
record CatalogImportReport(boolean applied, int rows, int created, int updated, int unchanged, int priceCellsIgnored,
                           int derivedCellsIgnored, int problemRows, List<Problem> problems) {
    CatalogImportReport { problems = List.copyOf(problems); }

    /** One problem: sheet row number, template column name or null, code, and the row's name cut to 160. */
    record Problem(int row, String column, String code, String product) {}
}
