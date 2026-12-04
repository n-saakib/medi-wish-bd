package bd.mediwish.catalog;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.function.UnaryOperator;
import java.util.stream.Stream;

import static bd.mediwish.catalog.ImportFixtures.formula;
import static bd.mediwish.catalog.ImportFixtures.workbook;
import static bd.mediwish.catalog.ImportFixtures.xlsx;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class XlsxSheetReaderTest {
    private static final List<Object> HEADER = List.copyOf(ImportFixtures.HEADER);

    private static List<Object> row(Object... cells) { return Arrays.asList(cells); }

    @Test
    void sharedAndInlineStringsGiveTheSameSheet() {
        var rows = List.of(HEADER, row(null, null, "MEDICINE", "Napa 500", null, "Paracetamol", "Tablet"));

        var shared = XlsxSheetReader.read(xlsx(rows));
        var inline = XlsxSheetReader.read(workbook(rows).inlineStrings().bytes());

        assertThat(inline).isEqualTo(shared);
        assertThat(shared.rows().get(1).get(3)).isEqualTo(ImportSheet.Cell.text("Napa 500"));
        assertThat(shared.rows().get(1).get(0)).isEqualTo(ImportSheet.Cell.MISSING);
        assertThat(shared.rowNumbers()).containsExactly(1, 2);
    }

    @Test
    void numericAndBooleanCellsBecomePlainText() {
        var sheet = XlsxSheetReader.read(xlsx(List.of(HEADER,
                row(new BigDecimal("12.5"), 100, true, false, new BigDecimal("1E+3")))));

        assertThat(sheet.rows().get(1)).extracting(ImportSheet.Cell::text)
                .containsExactly("12.5", "100", "true", "false", "1000");
    }

    /** V4 (Ticket 22.01): a 20-column export workbook is read whole; a huge derived number is an error cell. */
    @Test
    void aTwentyColumnExportWorkbookIsReadAndParsed() {
        var header = new ArrayList<Object>(CatalogExportRows.HEADERS);
        var data = new ArrayList<Object>(java.util.Collections.nCopies(15, null));
        data.set(2, "MEDICINE");
        data.set(3, "Napa");
        data.addAll(List.of(new BigDecimal("90.00"), "PRODUCT", "PERCENTAGE", new BigDecimal("10"),
                new ImportFixtures.RawNumber("1E999999999")));

        var sheet = XlsxSheetReader.read(xlsx(List.of(header, data)));

        assertThat(sheet.rows().getFirst()).extracting(ImportSheet.Cell::text)
                .containsExactlyElementsOf(CatalogExportRows.HEADERS);
        assertThat(sheet.rows().get(1)).hasSize(20);
        var input = CatalogImportRules.parse(sheet, false).getFirst();
        assertThat(input.derived()).containsExactly(ImportSheet.Cell.text("90.00"), ImportSheet.Cell.text("PRODUCT"),
                ImportSheet.Cell.text("PERCENTAGE"), ImportSheet.Cell.text("10"), ImportSheet.Cell.ERROR);
        assertThat(input.text(CatalogImportRules.NAME)).isEqualTo("Napa");
    }

    @Test
    void aNumberTooLongToWriteOutIsAnErrorCell() {
        var sheet = XlsxSheetReader.read(xlsx(List.of(HEADER, row(
                new ImportFixtures.RawNumber("1E999999999"),
                new ImportFixtures.RawNumber("1E-999999999"),
                new ImportFixtures.RawNumber("1E+29"),
                new ImportFixtures.RawNumber("0.000000000000000000000000000001")))));

        assertThat(sheet.rows().get(1)).containsExactly(ImportSheet.Cell.ERROR, ImportSheet.Cell.ERROR,
                ImportSheet.Cell.text("1" + "0".repeat(29)), ImportSheet.Cell.text("0.000000000000000000000000000001"));
    }

    @Test
    void aRowReachingPastSixtyFourCellsRefusesTheFile() {
        var wide = new ArrayList<Object>(java.util.Collections.nCopies(XlsxSheetReader.MAX_CELLS, null));
        wide.set(XlsxSheetReader.MAX_CELLS - 1, "x");
        assertThat(XlsxSheetReader.read(xlsx(List.of(HEADER, wide))).rows()).hasSize(2);

        wide.add("x");
        assertThatThrownBy(() -> XlsxSheetReader.read(xlsx(List.of(HEADER, wide))))
                .isInstanceOf(InvalidImportFileException.class);
    }

    @Test
    void formulaCellsAreFlaggedAndTheirCachedValuesAreNeverRead() {
        var sheet = XlsxSheetReader.read(xlsx(List.of(HEADER, row(
                formula("1+1", "2"),
                formula("CONCATENATE(\"a\",\"b\")", "ab"),
                formula("TRUE()", null),
                new ImportFixtures.Formula("1=1", "1", "b"),
                new ImportFixtures.Formula("A1", "Napa", "inlineStr")))));

        assertThat(sheet.rows().get(1)).hasSize(5).allSatisfy(cell -> {
            assertThat(cell.formula()).isTrue();
            assertThat(cell.text()).isNull();
        });
    }

    @Test
    void anErrorCellIsFlagged() {
        var sheet = XlsxSheetReader.read(xlsx(List.of(HEADER, row("Napa", ImportFixtures.ERROR))));
        assertThat(sheet.rows().get(1).get(1)).isEqualTo(ImportSheet.Cell.ERROR);
    }

    @Test
    void hiddenColumnsAndRowsAreReadLikeVisibleOnes() {
        var rows = List.of(HEADER, row(null, null, "MEDICINE", "Napa", null, null, null, null, null, null, null,
                null, null, "99.00"));
        var sheet = XlsxSheetReader.read(workbook(rows).hiddenColumn(13).hiddenRows().bytes());

        assertThat(sheet.rows().get(1).get(13).text()).isEqualTo("99.00");
    }

    @Test
    void onlyTheFirstSheetIsRead() {
        var sheet = XlsxSheetReader.read(workbook(List.of(HEADER, row("first")))
                .secondSheet(List.of(HEADER, row("second"), row("third"))).bytes());

        assertThat(sheet.rows()).hasSize(2);
        assertThat(sheet.rows().get(1).getFirst().text()).isEqualTo("first");
    }

    @Test
    void emptyRowsAreSkippedAndRowNumbersAreKept() {
        var sheet = XlsxSheetReader.read(xlsx(List.of(HEADER, row(), row("", " "), row("Napa"), row(), row(""))));

        assertThat(sheet.rows()).hasSize(2);
        assertThat(sheet.rowNumbers()).containsExactly(1, 4);
    }

    @Test
    void moreThanOneThousandDataRowsAreTooMany() {
        var rows = new ArrayList<List<Object>>();
        rows.add(HEADER);
        for (int i = 0; i < 1_000; i++) rows.add(row("Napa"));
        assertThat(XlsxSheetReader.read(xlsx(rows)).rows()).hasSize(1_001);

        rows.add(row("Napa"));
        assertThatThrownBy(() -> XlsxSheetReader.read(xlsx(rows))).isInstanceOf(ImportTooManyRowsException.class);
    }

    static Stream<UnaryOperator<ImportFixtures.Workbook>> hazards() {
        return Stream.of(
                ImportFixtures.Workbook::macroEnabled,
                ImportFixtures.Workbook::binarySheet,
                ImportFixtures.Workbook::vbaProject,
                workbook -> workbook.duplicateEntry("xl/workbook.xml"),
                workbook -> workbook.entries(300),
                workbook -> workbook.inflating("xl/media/large.bin", 40 * 1024 * 1024),
                workbook -> workbook.inflating("xl/media/a.bin", 12 * 1024 * 1024)
                        .inflating("xl/media/b.bin", 12 * 1024 * 1024).inflating("xl/media/c.bin", 12 * 1024 * 1024),
                ImportFixtures.Workbook::doctypeEntity);
    }

    @ParameterizedTest
    @MethodSource("hazards")
    void everyHazardIsRefused(UnaryOperator<ImportFixtures.Workbook> hazard) {
        byte[] bytes = hazard.apply(workbook(List.of(HEADER, row("Napa")))).bytes();
        assertThatThrownBy(() -> XlsxSheetReader.read(bytes)).isInstanceOf(InvalidImportFileException.class);
    }

    @Test
    void theUnmodifiedFixtureIsReadable() {
        assertThat(XlsxSheetReader.read(workbook(List.of(HEADER, row("Napa"))).entries(150).bytes()).rows())
                .hasSize(2);
    }

    @Test
    void aWorkbookFromTheCatalogExportWithZip64DataDescriptorsIsReadable() throws Exception {
        var out = new java.io.ByteArrayOutputStream();
        var row = new ArrayList<String>(CatalogImportRules.COLUMNS.size());
        for (int column = 0; column < CatalogImportRules.COLUMNS.size(); column++) row.add("v" + column);
        try (var sink = new XlsxExportSink(out)) {
            sink.row(CatalogImportRules.COLUMNS);
            sink.row(row);
        }
        byte[] bytes = out.toByteArray();
        // Positive control: the writer streams entries with data descriptors (flag bit 3) as ZIP64 (version 45).
        assertThat(bytes[6] & 8).isEqualTo(8);
        assertThat(bytes[4]).isEqualTo((byte) 45);

        var sheet = XlsxSheetReader.read(bytes);

        assertThat(sheet.rows()).hasSize(2);
        assertThat(sheet.rows().get(1)).extracting(ImportSheet.Cell::text).containsExactlyElementsOf(row);
    }

    @Test
    void aLegacyWorkbookOrATextFileIsRefused() {
        byte[] ole2 = {(byte) 0xD0, (byte) 0xCF, 0x11, (byte) 0xE0, (byte) 0xA1, (byte) 0xB1, 0x1A, (byte) 0xE1};
        assertThatThrownBy(() -> XlsxSheetReader.read(ole2)).isInstanceOf(InvalidImportFileException.class);
        assertThatThrownBy(() -> XlsxSheetReader.read(ImportFixtures.csv(ImportFixtures.headerLine())))
                .isInstanceOf(InvalidImportFileException.class);
        assertThatThrownBy(() -> XlsxSheetReader.read("PK\u0003\u0004 not a zip".getBytes(StandardCharsets.ISO_8859_1)))
                .isInstanceOf(InvalidImportFileException.class);
    }

    @Test
    void aLocalHeaderNameThatDiffersFromTheCentralDirectoryIsRefused() {
        byte[] bytes = workbook(List.of(HEADER, row("Napa"))).bytes();
        int local = localHeaderOffsets(bytes).get("xl/sharedStrings.xml");
        int lastNameByte = local + 30 + int16(bytes, local + 26) - 1;
        bytes[lastNameByte] = 'x';

        assertThatThrownBy(() -> XlsxSheetReader.read(bytes)).isInstanceOf(InvalidImportFileException.class);
    }

    @Test
    void anEntryHiddenFromTheLocalHeaderScanIsRefused() {
        byte[] bytes = workbook(List.of(HEADER, row("Napa"))).inflating("xl/media/hidden.bin", 1024).bytes();
        int local = localHeaderOffsets(bytes).get("xl/media/hidden.bin");
        bytes[local] = 0;
        bytes[local + 1] = 0;

        assertThatThrownBy(() -> XlsxSheetReader.read(bytes)).isInstanceOf(InvalidImportFileException.class);
    }

    /** Entry name to local header offset, read from the central directory. */
    private static java.util.Map<String, Integer> localHeaderOffsets(byte[] bytes) {
        int end = bytes.length - 22;
        while (int32(bytes, end) != 0x06054b50) end--;
        var offsets = new java.util.HashMap<String, Integer>();
        int at = int32(bytes, end + 16);
        for (int i = 0; i < int16(bytes, end + 10); i++) {
            int nameLength = int16(bytes, at + 28);
            offsets.put(new String(bytes, at + 46, nameLength, StandardCharsets.UTF_8), int32(bytes, at + 42));
            at += 46 + nameLength + int16(bytes, at + 30) + int16(bytes, at + 32);
        }
        return offsets;
    }

    private static int int16(byte[] bytes, int at) { return (bytes[at] & 0xFF) | (bytes[at + 1] & 0xFF) << 8; }

    private static int int32(byte[] bytes, int at) { return int16(bytes, at) | int16(bytes, at + 2) << 16; }

    @Test
    void anArchiveWithoutTheWorkbookContentTypeIsRefused() {
        byte[] document = workbook(List.of(HEADER, row("Napa")))
                .mainType("application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml").bytes();
        assertThatThrownBy(() -> XlsxSheetReader.read(document)).isInstanceOf(InvalidImportFileException.class);
    }
}
