package bd.mediwish.catalog;

import de.siegmar.fastcsv.reader.CsvReader;
import de.siegmar.fastcsv.reader.CsvRecord;
import org.junit.jupiter.api.Test;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

class CsvExportSinkTest {
    private static final String ID = "6c1d9a0e-2b7f-4e11-8d3a-5f0e9b2c7a14";

    @Test
    void outputStartsWithAByteOrderMarkAndEndsLinesWithCrlf() throws IOException {
        byte[] bytes = write(CatalogExportRows.HEADERS, cells(CatalogImportRules.NAME, "Napa"));

        assertThat(Arrays.copyOf(bytes, 3)).containsExactly(0xEF, 0xBB, 0xBF);
        String text = new String(bytes, 3, bytes.length - 3, StandardCharsets.UTF_8);
        assertThat(text).startsWith(String.join(",", CatalogExportRows.HEADERS) + "\r\n").endsWith("\r\n");
        assertThat(text.replace("\r\n", "")).doesNotContain("\n").doesNotContain("\r");
    }

    @Test
    void commasQuotesAndLineBreaksStayInsideOneCell() throws IOException {
        var row = cells(CatalogImportRules.NAME, "Napa, extra");
        row.set(3, "He said \"x\"");
        row.set(9, "first\r\nsecond");

        assertThat(read(write(row))).containsExactly(row);
    }

    /** U-C3 and U-C4: only the free-text columns get the formula guard; every other column is written unchanged. */
    @Test
    void onlyTextColumnsGetTheFormulaGuard() throws IOException {
        var row = new ArrayList<String>();
        for (int column = 0; column < CatalogExportRows.HEADERS.size(); column++) row.add("=x" + column);

        var written = read(write(row)).getFirst();

        assertThat(written).hasSize(CatalogExportRows.HEADERS.size());
        for (int column = 0; column < written.size(); column++) {
            String expected = CatalogExportRows.TEXT_COLUMNS.contains(column) ? "'=x" + column : "=x" + column;
            assertThat(written.get(column)).as("column %d", column).isEqualTo(expected);
        }
    }

    @Test
    void aHyperlinkFormulaInATextColumnIsWrittenWithOneLeadingQuote() throws IOException {
        var row = cells(CatalogImportRules.NAME, "=HYPERLINK(\"http://x\",\"y\")");

        assertThat(read(write(row)).getFirst().get(CatalogImportRules.NAME))
                .isEqualTo("'=HYPERLINK(\"http://x\",\"y\")");
    }

    @Test
    void bengaliTextRoundTrips() throws IOException {
        assertThat(read(write(cells(CatalogImportRules.NAME, "নাপা"))).getFirst().get(CatalogImportRules.NAME))
                .isEqualTo("নাপা");
    }

    /** A 15-cell row with the given cell changed; every other cell is ordinary text. */
    private static List<String> cells(int index, String value) {
        var row = new ArrayList<String>();
        for (int column = 0; column < CatalogExportRows.HEADERS.size(); column++) row.add("v" + column);
        row.set(0, UUID.fromString(ID).toString());
        row.set(index, value);
        return row;
    }

    @SafeVarargs
    private static byte[] write(List<String>... rows) throws IOException {
        var out = new ByteArrayOutputStream();
        try (var sink = new CsvExportSink(out)) {
            for (var row : rows) sink.row(row);
        }
        return out.toByteArray();
    }

    private static List<List<String>> read(byte[] bytes) throws IOException {
        try (CsvReader<CsvRecord> reader = CsvReader.builder().detectBomHeader(true)
                .ofCsvRecord(new ByteArrayInputStream(bytes), StandardCharsets.UTF_8)) {
            return reader.stream().map(CsvRecord::getFields).toList();
        }
    }
}
