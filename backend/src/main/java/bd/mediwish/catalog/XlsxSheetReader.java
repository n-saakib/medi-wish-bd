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
import java.util.zip.DataFormatException;
import java.util.zip.Inflater;

/**
 * Reads the first sheet of an .xlsx file into an {@link ImportSheet}. A zip pre-scan bounds the archive before
 * the workbook parser sees it; formulas are flagged, never evaluated, and their cached values are never read.
 */
final class XlsxSheetReader {
    static final int MAX_ENTRIES = 200;
    static final long MAX_ENTRY_BYTES = 16L * 1024 * 1024;
    static final long MAX_TOTAL_BYTES = 32L * 1024 * 1024;
    /** A row reaching past this many cells is not a catalog file; the export writes 20 (15 template, 5 derived). */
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
    private static void preScan(byte[] bytes) {
        var lowerNames = new HashSet<String>();
        byte[] contentTypes = null;
        long total = 0;
        for (var entry : entries(bytes)) {
            String lower = entry.name().toLowerCase(Locale.ROOT);
            if (!lowerNames.add(lower) || lower.endsWith("vbaproject.bin")) throw new InvalidImportFileException();
            var kept = lower.equals(CONTENT_TYPES) ? new ByteArrayOutputStream() : null;
            total += inflate(bytes, entry, MAX_TOTAL_BYTES - total, kept);
            if (kept != null) contentTypes = kept.toByteArray();
        }
        if (contentTypes == null) throw new InvalidImportFileException();
        String types = new String(contentTypes, StandardCharsets.UTF_8);
        String lowerTypes = types.toLowerCase(Locale.ROOT);
        if (!types.contains(WORKBOOK_TYPE) || lowerTypes.contains("macroenabled") || lowerTypes.contains("sheet.binary")) {
            throw new InvalidImportFileException();
        }
    }

    /** One archive entry: its name, where its compressed bytes start, how many there are, and its method. */
    private record Entry(String name, int data, int compressed, int method) {}

    /**
     * The entries of the central directory, which the workbook parser uses, in archive order. They must tile the
     * archive from byte 0 without gaps or overlaps, each local header carrying the central name, so no entry is
     * hidden from the size limits. A data descriptor may be the classic (12 or 16 bytes) or the ZIP64 form (20 or
     * 24 bytes) that streaming writers such as the catalog export's emit.
     */
    private static List<Entry> entries(byte[] bytes) {
        int end = -1;
        for (int at = bytes.length - 22; at >= Math.max(0, bytes.length - 22 - 0xFFFF); at--) {
            if (int32(bytes, at) == 0x06054b50) { end = at; break; }
        }
        if (end < 0) throw new InvalidImportFileException();
        int count = int16(bytes, end + 10);
        long directory = int32(bytes, end + 16) & 0xFFFFFFFFL;
        if (count > MAX_ENTRIES || directory >= end) throw new InvalidImportFileException();
        var central = new java.util.TreeMap<Long, int[]>();
        var names = new java.util.HashMap<Long, String>();
        int at = (int) directory;
        for (int i = 0; i < count; i++) {
            if (at + 46 > end || int32(bytes, at) != 0x02014b50) throw new InvalidImportFileException();
            int nameLength = int16(bytes, at + 28);
            if (at + 46 + nameLength > end) throw new InvalidImportFileException();
            long local = int32(bytes, at + 42) & 0xFFFFFFFFL;
            long compressed = int32(bytes, at + 20) & 0xFFFFFFFFL;
            int flags = int16(bytes, at + 8);
            // Encrypted entries and ZIP64 sizes in the directory (over 4 GB) are never a template file.
            if ((flags & 1) != 0 || compressed >= directory) throw new InvalidImportFileException();
            if (central.put(local, new int[] {(int) compressed, flags, int16(bytes, at + 10)}) != null) {
                throw new InvalidImportFileException();
            }
            names.put(local, new String(bytes, at + 46, nameLength, StandardCharsets.UTF_8));
            at += 46 + nameLength + int16(bytes, at + 30) + int16(bytes, at + 32);
        }
        var entries = new ArrayList<Entry>(count);
        var locals = new ArrayList<>(central.keySet());
        long expected = 0;
        for (int i = 0; i < locals.size(); i++) {
            long local = locals.get(i);
            if (local != expected || local + 30 > directory || int32(bytes, (int) local) != 0x04034b50) {
                throw new InvalidImportFileException();
            }
            int[] info = central.get(local);
            int nameLength = int16(bytes, (int) local + 26);
            long data = local + 30 + nameLength + int16(bytes, (int) local + 28);
            String name = names.get(local);
            if (data > directory || !new String(bytes, (int) local + 30, nameLength, StandardCharsets.UTF_8).equals(name)) {
                throw new InvalidImportFileException();
            }
            expected = data + info[0];
            long next = i + 1 < locals.size() ? locals.get(i + 1) : directory;
            if ((info[1] & 8) != 0) {
                if (expected + 4 > directory) throw new InvalidImportFileException();
                long classic = expected + (int32(bytes, (int) expected) == 0x08074b50 ? 16 : 12);
                expected = classic == next ? classic : classic + 8;
            }
            if (expected > directory) throw new InvalidImportFileException();
            entries.add(new Entry(name, (int) data, info[0], info[2]));
        }
        if (expected != directory) throw new InvalidImportFileException();
        return entries;
    }

    /** Inflates one entry within its own and the remaining total limit; returns its size. */
    private static long inflate(byte[] bytes, Entry entry, long budget, ByteArrayOutputStream kept) {
        long limit = Math.min(MAX_ENTRY_BYTES, budget);
        if (entry.method() == 0) {
            if (entry.compressed() > limit) throw new InvalidImportFileException();
            if (kept != null) kept.write(bytes, entry.data(), entry.compressed());
            return entry.compressed();
        }
        if (entry.method() != 8) throw new InvalidImportFileException();
        var inflater = new Inflater(true);
        try {
            inflater.setInput(bytes, entry.data(), entry.compressed());
            var buffer = new byte[8192];
            long size = 0;
            boolean padded = false;
            while (!inflater.finished()) {
                int read = inflater.inflate(buffer);
                if (read == 0 && inflater.needsInput() && !padded) {
                    // A raw deflate stream may need one extra byte to report its end.
                    inflater.setInput(new byte[1]);
                    padded = true;
                } else if (read == 0 && (inflater.needsInput() || inflater.needsDictionary())) {
                    throw new InvalidImportFileException();
                }
                size += read;
                if (size > limit) throw new InvalidImportFileException();
                if (kept != null) kept.write(buffer, 0, read);
            }
            return size;
        } catch (DataFormatException corrupt) {
            throw new InvalidImportFileException();
        } finally {
            inflater.end();
        }
    }

    private static int int16(byte[] bytes, int at) {
        return (bytes[at] & 0xFF) | (bytes[at + 1] & 0xFF) << 8;
    }

    private static int int32(byte[] bytes, int at) {
        return int16(bytes, at) | int16(bytes, at + 2) << 16;
    }
}
