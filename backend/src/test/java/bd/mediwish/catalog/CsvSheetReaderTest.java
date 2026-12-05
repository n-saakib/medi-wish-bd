package bd.mediwish.catalog;

import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

import static bd.mediwish.catalog.ImportFixtures.csv;
import static bd.mediwish.catalog.ImportFixtures.headerLine;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class CsvSheetReaderTest {
    private static final String ROW = ",,MEDICINE,Napa,,Paracetamol,Tablet,,Pain,Strip,,false,,,";

    @Test
    void plainRowsKeepTheirTextAndSheetRowNumbers() {
        var sheet = CsvSheetReader.read(csv(headerLine(), ROW, ROW.replace("Napa", "Ace")));

        assertThat(sheet.rows()).hasSize(3);
        assertThat(sheet.rowNumbers()).containsExactly(1, 2, 3);
        assertThat(texts(sheet.rows().get(0))).isEqualTo(ImportFixtures.HEADER);
        assertThat(sheet.rows().get(2).get(3)).isEqualTo(ImportSheet.Cell.text("Ace"));
        assertThat(sheet.rows().get(1)).noneMatch(cell -> cell.formula() || cell.error());
    }

    /** V4 (Ticket 22.01): a 20-column export CSV is read whole and its derived cells stay apart. */
    @Test
    void aTwentyColumnExportFileIsReadAndParsed() {
        var sheet = CsvSheetReader.read(csv(String.join(",", CatalogExportRows.HEADERS),
                ROW + ",90.00,PRODUCT,PERCENTAGE,10,10.00"));

        assertThat(sheet.rows()).allSatisfy(row -> assertThat(row).hasSize(20));
        var input = CatalogImportRules.parse(sheet, true).getFirst();
        assertThat(texts(input.cells())).isEqualTo(texts(CatalogImportRules.parse(
                CsvSheetReader.read(csv(headerLine(), ROW)), true).getFirst().cells()));
        assertThat(texts(input.derived())).containsExactly("90.00", "PRODUCT", "PERCENTAGE", "10", "10.00");
    }

    @Test
    void quotedCommaAndQuotedLineBreakStayInOneField() {
        var sheet = CsvSheetReader.read(csv(headerLine(),
                ",,MEDICINE,\"Napa, 500\",,Paracetamol,Tablet,,Pain,Strip,\"Line one\r\nLine two\",false,,,", ROW));

        assertThat(sheet.rows().get(1).get(3).text()).isEqualTo("Napa, 500");
        assertThat(sheet.rows().get(1).get(10).text()).isEqualTo("Line one\r\nLine two");
        assertThat(sheet.rowNumbers()).containsExactly(1, 2, 3);
    }

    @Test
    void aLeadingByteOrderMarkIsRemoved() {
        byte[] body = csv(headerLine(), ROW);
        byte[] withBom = new byte[body.length + 3];
        withBom[0] = (byte) 0xEF; withBom[1] = (byte) 0xBB; withBom[2] = (byte) 0xBF;
        System.arraycopy(body, 0, withBom, 3, body.length);

        assertThat(CsvSheetReader.read(withBom).rows().getFirst().getFirst().text()).isEqualTo("id");
    }

    @Test
    void blankLinesAreSkippedButCountAsSheetRows() {
        var sheet = CsvSheetReader.read(csv("", headerLine(), "", ROW, "", ""));

        assertThat(sheet.rows()).hasSize(2);
        assertThat(sheet.rowNumbers()).containsExactly(2, 4);
    }

    @Test
    void invalidUtf8IsRefused() {
        byte[] body = csv(headerLine(), ROW);
        body[body.length - 5] = (byte) 0xC3;
        assertThatThrownBy(() -> CsvSheetReader.read(body)).isInstanceOf(InvalidImportFileException.class);
    }

    @Test
    void anUnclosedQuoteIsRefused() {
        assertThatThrownBy(() -> CsvSheetReader.read(csv(headerLine(), ROW.replace("Napa", "\"Napa"))))
                .isInstanceOf(InvalidImportFileException.class);
    }

    @Test
    void anUnclosedQuoteInTheLastFieldOfTheLastRowIsRefused() {
        // The field count still matches here, so only the unclosed-quote check refuses the file.
        assertThatThrownBy(() -> CsvSheetReader.read(csv(headerLine(), ROW + "\"1.00")))
                .isInstanceOf(InvalidImportFileException.class);
    }

    @Test
    void aRowWithTooFewOrTooManyFieldsIsRefused() {
        assertThatThrownBy(() -> CsvSheetReader.read(csv(headerLine(), ROW.substring(0, ROW.length() - 1))))
                .isInstanceOf(InvalidImportFileException.class);
        assertThatThrownBy(() -> CsvSheetReader.read(csv(headerLine(), ROW + ",")))
                .isInstanceOf(InvalidImportFileException.class);
    }

    @Test
    void aSeventyThousandCharacterFieldIsRefused() {
        String longRow = ROW.replace("Napa", "\"" + "x".repeat(70_000) + "\"");
        assertThatThrownBy(() -> CsvSheetReader.read(csv(headerLine(), longRow)))
                .isInstanceOf(InvalidImportFileException.class);
        assertThat(CsvSheetReader.read(csv(headerLine(), ROW.replace("Napa", "x".repeat(4_000)))).rows()).hasSize(2);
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

    @Test
    void zipBytesAreNotReadAsText() {
        byte[] zip = "PK\u0003\u0004rest".getBytes(StandardCharsets.ISO_8859_1);
        assertThatThrownBy(() -> CsvSheetReader.read(zip)).isInstanceOf(InvalidImportFileException.class);
        assertThatThrownBy(() -> CsvSheetReader.read(ImportFixtures.xlsx(List.of(List.of("id")))))
                .isInstanceOf(InvalidImportFileException.class);
    }

    @Test
    void formulaLikeTextIsReturnedAsPlainText() {
        var sheet = CsvSheetReader.read(csv(headerLine(), ROW.replace("Napa", "=SUM(A1)")));
        assertThat(sheet.rows().get(1).get(3)).isEqualTo(ImportSheet.Cell.text("=SUM(A1)"));
    }

    private static List<String> texts(List<ImportSheet.Cell> cells) {
        return Arrays.asList(cells.stream().map(ImportSheet.Cell::text).toArray(String[]::new));
    }
}
