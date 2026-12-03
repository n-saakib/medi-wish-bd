package bd.mediwish.catalog;

import java.io.Closeable;
import java.io.IOException;
import java.io.OutputStream;
import java.util.List;

/** Writes export rows of text cells in one file format; closing finishes the file and closes the stream. */
interface CatalogExportSink extends Closeable {
    void row(List<String> cells) throws IOException;

    static CatalogExportSink open(CatalogExportFormat format, OutputStream out) throws IOException {
        return switch (format) {
            case CSV -> new CsvExportSink(out);
            case XLSX -> new XlsxExportSink(out);
        };
    }
}
