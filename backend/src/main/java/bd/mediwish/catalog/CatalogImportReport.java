package bd.mediwish.catalog;

import java.util.List;

/** The preview or apply result of one import file; every count is a number of data rows. */
record CatalogImportReport(boolean applied, int rows, int created, int updated, int unchanged, int priceCellsIgnored,
                           int problemRows, List<Problem> problems) {
    CatalogImportReport { problems = List.copyOf(problems); }

    /** One problem: sheet row number, template column name or null, code, and the row's name cut to 160. */
    record Problem(int row, String column, String code, String product) {}
}
