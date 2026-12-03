package bd.mediwish.catalog;

import org.dhatim.fastexcel.reader.ReadableWorkbook;
import org.dhatim.fastexcel.reader.ReadingOptions;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * Reads the first sheet of an .xlsx file into an {@link ImportSheet}. A zip pre-scan bounds the archive before
 * the workbook parser sees it; formulas are flagged, never evaluated, and their cached values are never read.
 */
final class XlsxSheetReader {
    static final int MAX_ENTRIES = 200;
    static final long MAX_ENTRY_BYTES = 16L * 1024 * 1024;
    static final long MAX_TOTAL_BYTES = 32L * 1024 * 1024;
    /** The template has 15 columns; a row reaching past this many cells is not a template file. */
    static final int MAX_CELLS = 64;
    static final int MAX_NUMBER_DIGITS = 30;
    private static final String CONTENT_TYPES = "[content_types].xml";
    private static final String WORKBOOK_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml";

    private XlsxSheetReader() {}

    static boolean startsWithZip(byte[] bytes) {
        return bytes.length >= 4 && bytes[0] == 0x50 && bytes[1] == 0x4B && bytes[2] == 0x03 && bytes[3] == 0x04;
    }

    static ImportSheet read(byte[] bytes) {
        if (bytes == null || !startsWithZip(bytes)) throw new InvalidImportFileException();
        try {
            preScan(bytes);
            var rows = new ArrayList<List<ImportSheet.Cell>>();
            var numbers = new ArrayList<Integer>();
            try (var workbook = new ReadableWorkbook(new ByteArrayInputStream(bytes), new ReadingOptions(false, true));
                 var sheetRows = workbook.getFirstSheet().openStream()) {
                int previous = 0;
                for (var iterator = sheetRows.iterator(); iterator.hasNext(); ) {
                    var row = iterator.next();
                    // Rows normally carry their 1-based number; without one the parser counts from 0.
                    int number = Math.max(previous + 1, row.getRowNum());
                    previous = number;
                    if (row.getCellCount() > MAX_CELLS) throw new InvalidImportFileException();
                    var cells = new ArrayList<ImportSheet.Cell>(row.getCellCount());
                    for (int column = 0; column < row.getCellCount(); column++) cells.add(cell(row.getCell(column)));
                    if (cells.stream().allMatch(ImportSheet.Cell::blank)) continue;
                    if (rows.size() == CatalogImportRules.MAX_ROWS + 1) throw new ImportTooManyRowsException();
                    rows.add(cells);
                    numbers.add(number);
                }
            }
            return new ImportSheet(rows, numbers);
        } catch (ImportTooManyRowsException | InvalidImportFileException expected) {
            throw expected;
        } catch (IOException | RuntimeException unreadable) {
            throw new InvalidImportFileException();
        }
    }

    private static ImportSheet.Cell cell(org.dhatim.fastexcel.reader.Cell cell) {
        if (cell == null) return ImportSheet.Cell.MISSING;
        return switch (cell.getType()) {
            case FORMULA -> ImportSheet.Cell.FORMULA;
            case ERROR -> ImportSheet.Cell.ERROR;
            case EMPTY -> ImportSheet.Cell.MISSING;
            case STRING -> ImportSheet.Cell.text((String) cell.getValue());
            case NUMBER -> number(new BigDecimal(cell.getRawValue()));
            case BOOLEAN -> ImportSheet.Cell.text(String.valueOf(cell.getValue()));
        };
    }

    /** A number whose plain form would be longer than any accepted cell (such as 1E999999999) is an error cell. */
    private static ImportSheet.Cell number(BigDecimal value) {
        if (value.scale() > MAX_NUMBER_DIGITS || value.precision() - value.scale() > MAX_NUMBER_DIGITS) {
            return ImportSheet.Cell.ERROR;
        }
        return ImportSheet.Cell.text(value.toPlainString());
    }

    /** Bounds entries and inflated size, refuses macros and binary sheets, and matches local and central names. */
    private static void preScan(byte[] bytes) throws IOException {
        var names = new ArrayList<String>();
        var lowerNames = new HashSet<String>();
        byte[] contentTypes = null;
        long total = 0;
        var buffer = new byte[8192];
        try (var zip = new ZipInputStream(new ByteArrayInputStream(bytes))) {
            ZipEntry entry;
            while ((entry = zip.getNextEntry()) != null) {
                String name = entry.getName();
                String lower = name.toLowerCase(Locale.ROOT);
                if (names.size() == MAX_ENTRIES || !lowerNames.add(lower) || lower.endsWith("vbaproject.bin")) {
                    throw new InvalidImportFileException();
                }
                names.add(name);
                var kept = lower.equals(CONTENT_TYPES) ? new ByteArrayOutputStream() : null;
                long size = 0;
                for (int read; (read = zip.read(buffer)) > 0; ) {
                    size += read;
                    total += read;
                    if (size > MAX_ENTRY_BYTES || total > MAX_TOTAL_BYTES) throw new InvalidImportFileException();
                    if (kept != null) kept.write(buffer, 0, read);
                }
                if (kept != null) contentTypes = kept.toByteArray();
            }
        }
        if (contentTypes == null) throw new InvalidImportFileException();
        String types = new String(contentTypes, StandardCharsets.UTF_8);
        String lowerTypes = types.toLowerCase(Locale.ROOT);
        if (!types.contains(WORKBOOK_TYPE) || lowerTypes.contains("macroenabled") || lowerTypes.contains("sheet.binary")) {
            throw new InvalidImportFileException();
        }
        if (!centralDirectoryNames(bytes).equals(names)) throw new InvalidImportFileException();
    }

    /**
     * The workbook parser opens entries through the central directory, the pre-scan through the local headers.
     * Requiring the central entries to tile the archive from byte 0 without gaps or overlaps, in the order and
     * with the names the pre-scan saw, keeps an entry hidden from the pre-scan from escaping its limits.
     */
    private static List<String> centralDirectoryNames(byte[] bytes) {
        int end = -1;
        for (int at = bytes.length - 22; at >= Math.max(0, bytes.length - 22 - 0xFFFF); at--) {
            if (int32(bytes, at) == 0x06054b50) { end = at; break; }
        }
        if (end < 0) throw new InvalidImportFileException();
        int count = int16(bytes, end + 10);
        long directory = int32(bytes, end + 16) & 0xFFFFFFFFL;
        if (count > MAX_ENTRIES || directory >= end) throw new InvalidImportFileException();
        var entries = new java.util.TreeMap<Long, String>();
        var sizes = new java.util.HashMap<Long, long[]>();
        int at = (int) directory;
        for (int i = 0; i < count; i++) {
            if (at + 46 > end || int32(bytes, at) != 0x02014b50) throw new InvalidImportFileException();
            int nameLength = int16(bytes, at + 28);
            if (at + 46 + nameLength > end) throw new InvalidImportFileException();
            long local = int32(bytes, at + 42) & 0xFFFFFFFFL;
            long compressed = int32(bytes, at + 20) & 0xFFFFFFFFL;
            if (entries.put(local, new String(bytes, at + 46, nameLength, StandardCharsets.UTF_8)) != null) {
                throw new InvalidImportFileException();
            }
            sizes.put(local, new long[] {compressed, int16(bytes, at + 8)});
            at += 46 + nameLength + int16(bytes, at + 30) + int16(bytes, at + 32);
        }
        long expected = 0;
        for (var entry : entries.entrySet()) {
            long local = entry.getKey();
            if (local != expected || local + 30 > directory || int32(bytes, (int) local) != 0x04034b50) {
                throw new InvalidImportFileException();
            }
            long[] size = sizes.get(local);
            expected = local + 30 + int16(bytes, (int) local + 26) + int16(bytes, (int) local + 28) + size[0];
            if ((size[1] & 8) != 0) {
                if (expected + 4 > directory) throw new InvalidImportFileException();
                expected += int32(bytes, (int) expected) == 0x08074b50 ? 16 : 12;
            }
        }
        if (expected != directory) throw new InvalidImportFileException();
        return List.copyOf(entries.values());
    }

    private static int int16(byte[] bytes, int at) {
        return (bytes[at] & 0xFF) | (bytes[at + 1] & 0xFF) << 8;
    }

    private static int int32(byte[] bytes, int at) {
        return int16(bytes, at) | int16(bytes, at + 2) << 16;
    }
}
