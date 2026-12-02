package bd.mediwish.catalog;

import org.dhatim.fastexcel.reader.Cell;
import org.dhatim.fastexcel.reader.CellType;
import org.dhatim.fastexcel.reader.ReadableWorkbook;
import org.dhatim.fastexcel.reader.Row;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.zip.ZipFile;

import static org.assertj.core.api.Assertions.assertThat;

class XlsxExportSinkTest {
    @TempDir Path temp;

    @Test
    void theProductsSheetHoldsEveryCellAsTheSameString() throws IOException {
        var row = new ArrayList<String>(List.of("6c1d9a0e-2b7f-4e11-8d3a-5f0e9b2c7a14", "MEDICINE", "Napa",
                "নাপা", "00123", "11.50", "true", "0", "", "He said \"x\", then\r\nleft"));
        byte[] bytes = write(List.of(CatalogExportRows.HEADERS, row));

        try (var workbook = new ReadableWorkbook(new ByteArrayInputStream(bytes))) {
            var sheet = workbook.getFirstSheet();
            assertThat(sheet.getName()).isEqualTo("Products");
            List<Row> rows = sheet.read();
            assertThat(rows).hasSize(2);
            assertThat(strings(rows.get(0))).isEqualTo(CatalogExportRows.HEADERS);
            assertThat(strings(rows.get(1))).isEqualTo(row);
            assertThat(rows.get(1).stream().map(Cell::getType)).containsOnly(CellType.STRING);
        }
    }

    @Test
    void aFormulaLikeNameIsAPlainStringCellWithoutAFormulaElement() throws IOException {
        byte[] bytes = write(List.of(List.of("id", "=1+1")));

        try (var workbook = new ReadableWorkbook(new ByteArrayInputStream(bytes))) {
            var cell = workbook.getFirstSheet().read().getFirst().getCell(1);
            assertThat(cell.getType()).isEqualTo(CellType.STRING);
            assertThat(cell.asString()).isEqualTo("=1+1");
        }
        String sheetXml = entry(bytes, "xl/worksheets/sheet1.xml");
        assertThat(sheetXml).contains("=1+1").doesNotContain("<f>").doesNotContain("<f ");
    }

    @Test
    void rowsAcrossSeveralFlushesAllReadBackInOrder() throws IOException {
        var rows = new ArrayList<List<String>>();
        for (int index = 0; index < 1_201; index++) rows.add(List.of("row-" + index, String.valueOf(index)));

        try (var workbook = new ReadableWorkbook(new ByteArrayInputStream(write(rows)))) {
            assertThat(workbook.getFirstSheet().read().stream().map(XlsxExportSinkTest::strings).toList())
                    .isEqualTo(rows);
        }
    }

    private static byte[] write(List<List<String>> rows) throws IOException {
        var out = new ByteArrayOutputStream();
        try (var sink = new XlsxExportSink(out)) {
            for (var row : rows) sink.row(row);
        }
        return out.toByteArray();
    }

    private static List<String> strings(Row row) {
        return row.stream().map(Cell::asString).toList();
    }

    /** Reads through the central directory: the streamed workbook's local headers carry no entry sizes. */
    private String entry(byte[] bytes, String name) throws IOException {
        Path file = Files.write(temp.resolve("workbook.xlsx"), bytes);
        try (var zip = new ZipFile(file.toFile())) {
            var entry = zip.getEntry(name);
            assertThat(entry).isNotNull();
            try (var in = zip.getInputStream(entry)) {
                return new String(in.readAllBytes(), StandardCharsets.UTF_8);
            }
        }
    }
}
