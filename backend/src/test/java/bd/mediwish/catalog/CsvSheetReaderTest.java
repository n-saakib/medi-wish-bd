package bd.mediwish.catalog;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.stream.Stream;

import static bd.mediwish.catalog.ImportFixtures.csv;
import static bd.mediwish.catalog.ImportFixtures.headerLine;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.junit.jupiter.params.provider.Arguments.arguments;

class CsvSheetReaderTest {
    private static final String ROW = ",,MEDICINE,Napa,,Paracetamol,Tablet,,Pain,Strip,,false,,,";

    @Test
    void plainRowsKeepTheirTextAndSheetRowNumbers() {
        byte[] body = csv(headerLine(), ROW, ROW.replace("Napa", "Ace"), ROW.replace("Napa", "=SUM(A1)"));
        var sheet = CsvSheetReader.read(body);

        assertThat(sheet.rows()).hasSize(4);
        assertThat(sheet.rowNumbers()).containsExactly(1, 2, 3, 4);
        assertThat(texts(sheet.rows().get(0))).isEqualTo(ImportFixtures.HEADER);
        assertThat(sheet.rows().get(2).get(3)).isEqualTo(ImportSheet.Cell.text("Ace"));
        // formula-like text stays text; the import rules refuse it
        assertThat(sheet.rows().get(3).get(3)).isEqualTo(ImportSheet.Cell.text("=SUM(A1)"));
        assertThat(sheet.rows().get(1)).noneMatch(cell -> cell.formula() || cell.error());

        byte[] withByteOrderMark = new byte[body.length + 3];
        withByteOrderMark[0] = (byte) 0xEF; withByteOrderMark[1] = (byte) 0xBB; withByteOrderMark[2] = (byte) 0xBF;
        System.arraycopy(body, 0, withByteOrderMark, 3, body.length);
        assertThat(CsvSheetReader.read(withByteOrderMark)).isEqualTo(sheet);
    }

    @Test
    void quotedCommaAndQuotedLineBreakStayInOneField() {
        var sheet = CsvSheetReader.read(csv(headerLine(),
                ",,MEDICINE,\"Napa, 500\",,Paracetamol,Tablet,,Pain,Strip,\"Line one\r\nLine two\",false,,,",
                ROW.replace("Napa", "x".repeat(4_000))));

        assertThat(sheet.rows().get(1).get(3).text()).isEqualTo("Napa, 500");
        assertThat(sheet.rows().get(1).get(10).text()).isEqualTo("Line one\r\nLine two");
        assertThat(sheet.rows().get(2).get(3).text()).isEqualTo("x".repeat(4_000));
        assertThat(sheet.rowNumbers()).containsExactly(1, 2, 3);
    }

    @Test
    void blankLinesAreSkippedButCountAsSheetRows() {
        var sheet = CsvSheetReader.read(csv("", headerLine(), "", ROW, "", ""));

        assertThat(sheet.rows()).hasSize(2);
        assertThat(sheet.rowNumbers()).containsExactly(2, 4);
    }

    static Stream<Arguments> unreadableFiles() {
        byte[] invalidUtf8 = csv(headerLine(), ROW);
        invalidUtf8[invalidUtf8.length - 5] = (byte) 0xC3;
        return Stream.of(
                arguments("invalid UTF-8", invalidUtf8),
                arguments("unclosed quote in the middle", csv(headerLine(), ROW.replace("Napa", "\"Napa"))),
                // the field count still matches, so only the unclosed-quote check refuses the file
                arguments("unclosed quote in the last field", csv(headerLine(), ROW + "\"1.00")),
                arguments("too few fields", csv(headerLine(), ROW.substring(0, ROW.length() - 1))),
                arguments("too many fields", csv(headerLine(), ROW + ",")),
                arguments("a field of 70,000 characters",
                        csv(headerLine(), ROW.replace("Napa", "\"" + "x".repeat(70_000) + "\""))),
                arguments("PK bytes", "PK\u0003\u0004rest".getBytes(StandardCharsets.ISO_8859_1)),
                arguments("a real XLSX", ImportFixtures.xlsx(List.of(List.of("id")))));
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("unreadableFiles")
    void anUnreadableFileIsRefused(String file, byte[] bytes) {
        assertThatThrownBy(() -> CsvSheetReader.read(bytes)).isInstanceOf(InvalidImportFileException.class);
    }

    @Test
    void moreThanOneThousandDataRowsAreTooMany() {
        var lines = new ArrayList<String>();
        lines.add(headerLine());
        for (int i = 0; i < 1_000; i++) lines.add(ROW);
        assertThat(CsvSheetReader.read(csv(lines.toArray(String[]::new))).rows()).hasSize(1_001);

        lines.add(ROW);
        assertThatThrownBy(() -> CsvSheetReader.read(csv(lines.toArray(String[]::new))))
                .isInstanceOf(ImportTooManyRowsException.class);
    }

    private static List<String> texts(List<ImportSheet.Cell> cells) {
        return Arrays.asList(cells.stream().map(ImportSheet.Cell::text).toArray(String[]::new));
    }
}
