package bd.mediwish.catalog;

import org.dhatim.fastexcel.Workbook;
import org.dhatim.fastexcel.Worksheet;

import java.io.IOException;
import java.io.OutputStream;
import java.util.List;

/** One-sheet workbook of inline string cells; strings are never evaluated, so no formula guard applies. */
final class XlsxExportSink implements CatalogExportSink {
    static final int FLUSH_ROWS = 500;
    private final OutputStream out;
    private final Workbook workbook;
    private final Worksheet sheet;
    private int rows;

    XlsxExportSink(OutputStream out) {
        this.out = out;
        workbook = new Workbook(out, "MediWish", "1.0");
        sheet = workbook.newWorksheet("Products");
    }

    @Override
    public void row(List<String> cells) throws IOException {
        for (int column = 0; column < cells.size(); column++) sheet.inlineString(rows, column, cells.get(column));
        rows++;
        if (rows % FLUSH_ROWS == 0) sheet.flush();
    }

    @Override
    public void close() throws IOException {
        try {
            workbook.finish();
        } finally {
            out.close();
        }
    }
}
