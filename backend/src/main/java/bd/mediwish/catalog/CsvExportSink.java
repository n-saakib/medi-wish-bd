package bd.mediwish.catalog;

import de.siegmar.fastcsv.writer.CsvWriter;
import de.siegmar.fastcsv.writer.LineDelimiter;

import java.io.IOException;
import java.io.OutputStream;
import java.io.OutputStreamWriter;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/** UTF-8 CSV with a byte-order mark, commas, CRLF and RFC 4180 quoting; text columns get the formula guard. */
final class CsvExportSink implements CatalogExportSink {
    private static final byte[] BOM = {(byte) 0xEF, (byte) 0xBB, (byte) 0xBF};
    private final CsvWriter writer;

    CsvExportSink(OutputStream out) throws IOException {
        out.write(BOM);
        writer = CsvWriter.builder().lineDelimiter(LineDelimiter.CRLF)
                .build(new OutputStreamWriter(out, StandardCharsets.UTF_8));
    }

    @Override
    public void row(List<String> cells) throws IOException {
        List<String> guarded = new ArrayList<>(cells.size());
        for (int column = 0; column < cells.size(); column++) {
            String cell = cells.get(column);
            guarded.add(CatalogExportRows.TEXT_COLUMNS.contains(column) ? CatalogExportRows.guard(cell) : cell);
        }
        writer.writeRecord(guarded);
    }

    @Override
    public void close() throws IOException {
        writer.close();
    }
}
