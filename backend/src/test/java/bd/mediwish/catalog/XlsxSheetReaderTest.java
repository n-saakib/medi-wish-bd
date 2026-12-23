package bd.mediwish.catalog;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.function.UnaryOperator;
import java.util.stream.Stream;
import java.util.zip.CRC32;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import java.util.zip.ZipOutputStream;

import static bd.mediwish.catalog.ImportFixtures.formula;
import static bd.mediwish.catalog.ImportFixtures.workbook;
import static bd.mediwish.catalog.ImportFixtures.xlsx;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.junit.jupiter.api.Assertions.assertTimeoutPreemptively;
import static org.junit.jupiter.params.provider.Arguments.arguments;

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
    void numbersAndBooleansBecomePlainTextAndATooLongNumberIsAnError() {
        var sheet = XlsxSheetReader.read(xlsx(List.of(HEADER,
                row(new BigDecimal("12.5"), 100, true, false, new BigDecimal("1E+3")),
                row(new ImportFixtures.RawNumber("1E999999999"), new ImportFixtures.RawNumber("1E-999999999"),
                        new ImportFixtures.RawNumber("1E+29"),
                        new ImportFixtures.RawNumber("0.000000000000000000000000000001")))));

        assertThat(sheet.rows().get(1)).extracting(ImportSheet.Cell::text)
                .containsExactly("12.5", "100", "true", "false", "1000");
        // too many integer digits and too large a scale are errors; 30 digits or 30 decimals are still read
        assertThat(sheet.rows().get(2)).containsExactly(ImportSheet.Cell.ERROR, ImportSheet.Cell.ERROR,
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
                new ImportFixtures.Formula("A1", "Napa", "inlineStr"),
                ImportFixtures.ERROR))));

        assertThat(sheet.rows().get(1)).hasSize(6);
        assertThat(sheet.rows().get(1).subList(0, 5)).allSatisfy(cell -> {
            assertThat(cell.formula()).isTrue();
            assertThat(cell.text()).isNull();
        });
        assertThat(sheet.rows().get(1).get(5)).isEqualTo(ImportSheet.Cell.ERROR);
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
    void theUnmodifiedFixtureIsReadable() throws IOException {
        byte[] bytes = workbook(List.of(HEADER, row("Napa"))).entries(150).bytes();
        var sheet = XlsxSheetReader.read(bytes);

        assertThat(sheet.rows()).hasSize(2);
        // other tools may store entries without compression
        assertThat(XlsxSheetReader.read(stored(bytes))).isEqualTo(sheet);
    }

    @Test
    void aWorkbookFromTheCatalogExportWithZip64DataDescriptorsIsReadable() throws Exception {
        var out = new ByteArrayOutputStream();
        var row = new ArrayList<String>(CatalogExportRows.HEADERS.size());
        for (int column = 0; column < CatalogImportRules.COLUMNS.size(); column++) row.add("v" + column);
        row.set(2, "MEDICINE");
        row.set(3, "Napa");
        List<String> derived = List.of("90.00", "PRODUCT", "PERCENTAGE", "10", "10.00");
        row.addAll(derived);
        try (var sink = new XlsxExportSink(out)) {
            sink.row(CatalogExportRows.HEADERS);
            sink.row(row);
        }
        byte[] bytes = out.toByteArray();
        // Positive control: the writer streams entries with data descriptors (flag bit 3) as ZIP64 (version 45).
        assertThat(bytes[6] & 8).isEqualTo(8);
        assertThat(bytes[4]).isEqualTo((byte) 45);

        var sheet = XlsxSheetReader.read(bytes);

        assertThat(sheet.rows()).hasSize(2);
        assertThat(sheet.rows().getFirst()).extracting(ImportSheet.Cell::text)
                .containsExactlyElementsOf(CatalogExportRows.HEADERS);
        assertThat(sheet.rows().get(1)).extracting(ImportSheet.Cell::text).containsExactlyElementsOf(row);
        var input = CatalogImportRules.parse(sheet, false).getFirst();
        assertThat(input.derived()).extracting(ImportSheet.Cell::text).containsExactlyElementsOf(derived);
        assertThat(input.text(CatalogImportRules.NAME)).isEqualTo("Napa");
    }

    static Stream<Arguments> foreignOrTamperedArchives() {
        byte[] renamed = workbook(List.of(HEADER, row("Napa"))).bytes();
        int local = localHeaderOffset(renamed, "xl/sharedStrings.xml");
        renamed[local + 30 + int16(renamed, local + 26) - 1] = 'x';

        byte[] hidden = workbook(List.of(HEADER, row("Napa"))).inflating("xl/media/hidden.bin", 1024).bytes();
        int hiddenAt = localHeaderOffset(hidden, "xl/media/hidden.bin");
        hidden[hiddenAt] = 0;
        hidden[hiddenAt + 1] = 0;

        return Stream.of(
                arguments("legacy OLE2 workbook", new byte[] {(byte) 0xD0, (byte) 0xCF, 0x11, (byte) 0xE0,
                        (byte) 0xA1, (byte) 0xB1, 0x1A, (byte) 0xE1}),
                arguments("CSV text", ImportFixtures.csv(ImportFixtures.headerLine())),
                arguments("PK that is no archive", "PK\u0003\u0004 not a zip".getBytes(StandardCharsets.ISO_8859_1)),
                arguments("local name unlike the central directory", renamed),
                arguments("entry hidden from the local header scan", hidden),
                arguments("no workbook content type", workbook(List.of(HEADER, row("Napa")))
                        .mainType("application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml")
                        .bytes()),
                // damage to a part the workbook does not use, so only the archive pre-scan can refuse it
                arguments("truncated deflate stream", damagedUnusedPart((bytes, central, header, data) ->
                        bytes[data] &= ~1)),
                arguments("corrupt deflate data", damagedUnusedPart((bytes, central, header, data) ->
                        bytes[data] = 0x07)),
                arguments("unsupported compression method", damagedUnusedPart((bytes, central, header, data) -> {
                    bytes[central + 10] = 12;
                    bytes[header + 8] = 12;
                })),
                arguments("encrypted entry", damagedUnusedPart((bytes, central, header, data) -> {
                    bytes[central + 8] |= 1;
                    bytes[header + 6] |= 1;
                })));
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("foreignOrTamperedArchives")
    void aForeignOrTamperedArchiveIsRefused(String archive, byte[] bytes) {
        // preemptive: a pre-scan that stops checking for the end of a stream would never return
        assertTimeoutPreemptively(Duration.ofSeconds(10), () ->
                assertThatThrownBy(() -> XlsxSheetReader.read(bytes)).isInstanceOf(InvalidImportFileException.class));
    }

    /** Where to damage one entry: its central directory record, its local header and its first compressed byte. */
    private interface Damage {
        void apply(byte[] bytes, int central, int local, int data);
    }

    private static byte[] damagedUnusedPart(Damage damage) {
        byte[] bytes = workbook(List.of(HEADER, row("Napa"))).inflating("docProps/unused.xml", 1024).bytes();
        int central = centralOffset(bytes, "docProps/unused.xml");
        int local = int32(bytes, central + 42);
        damage.apply(bytes, central, local, local + 30 + int16(bytes, local + 26) + int16(bytes, local + 28));
        return bytes;
    }

    private static byte[] stored(byte[] archive) throws IOException {
        var out = new ByteArrayOutputStream();
        try (var in = new ZipInputStream(new ByteArrayInputStream(archive)); var zip = new ZipOutputStream(out)) {
            for (var entry = in.getNextEntry(); entry != null; entry = in.getNextEntry()) {
                byte[] content = in.readAllBytes();
                var crc = new CRC32();
                crc.update(content);
                var copy = new ZipEntry(entry.getName());
                copy.setMethod(ZipEntry.STORED);
                copy.setSize(content.length);
                copy.setCrc(crc.getValue());
                zip.putNextEntry(copy);
                zip.write(content);
                zip.closeEntry();
            }
        }
        return out.toByteArray();
    }

    private static int localHeaderOffset(byte[] bytes, String name) {
        return int32(bytes, centralOffset(bytes, name) + 42);
    }

    /** Offset of the entry's record in the central directory. */
    private static int centralOffset(byte[] bytes, String name) {
        int end = bytes.length - 22;
        while (int32(bytes, end) != 0x06054b50) end--;
        int at = int32(bytes, end + 16);
        for (int i = 0; i < int16(bytes, end + 10); i++) {
            int nameLength = int16(bytes, at + 28);
            if (name.equals(new String(bytes, at + 46, nameLength, StandardCharsets.UTF_8))) return at;
            at += 46 + nameLength + int16(bytes, at + 30) + int16(bytes, at + 32);
        }
        throw new IllegalArgumentException(name);
    }

    private static int int16(byte[] bytes, int at) { return (bytes[at] & 0xFF) | (bytes[at + 1] & 0xFF) << 8; }

    private static int int32(byte[] bytes, int at) { return int16(bytes, at) | int16(bytes, at + 2) << 16; }
}
