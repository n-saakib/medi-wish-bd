package bd.mediwish.report;

import de.siegmar.fastcsv.writer.CsvWriter;
import de.siegmar.fastcsv.writer.LineDelimiter;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStreamWriter;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.format.DateTimeFormatter;
import java.util.List;
import java.util.regex.Pattern;

/**
 * The report file: the UTF-8 byte-order mark, one header row and one data row of the five measures with the period,
 * timezone, generation time and data-as-of time, commas and CRLF. Built in memory, apart from how it is delivered.
 * No cell holds user-entered text, so every cell must match its own fixed pattern; a cell that does not fails the export
 * (the message names the column, never the value) instead of writing a file a spreadsheet could read as a formula.
 */
final class ReportCsv {
    /** The file and the name it is offered under. */
    record File(String fileName, byte[] content) {}

    private static final byte[] BOM = {(byte) 0xEF, (byte) 0xBB, (byte) 0xBF};
    /** Whole seconds in Asia/Dhaka: the pattern prints no fraction, so it floors, and always prints the seconds. */
    private static final DateTimeFormatter TIME = DateTimeFormatter.ofPattern("uuuu-MM-dd'T'HH:mm:ssxxx")
            .withZone(ReportCalendar.ZONE);
    private static final String DATE = "[0-9]{4}-[0-9]{2}-[0-9]{2}";
    private static final String TIMESTAMP = DATE + "T[0-9]{2}:[0-9]{2}:[0-9]{2}\\+06:00";
    private static final String MONEY = "(?:0|[1-9][0-9]{0,10})\\.[0-9]{2}";
    private static final List<Column> COLUMNS = List.of(
            new Column("period", "TODAY|LAST_7_DAYS|LAST_30_DAYS|CUSTOM"),
            new Column("from", DATE),
            new Column("to", DATE),
            new Column("timezone", "Asia/Dhaka"),
            new Column("generatedAt", TIMESTAMP),
            new Column("dataAsOf", TIMESTAMP),
            new Column("ordersPlaced", "0|[1-9][0-9]*"),
            new Column("originalOrderValue", MONEY),
            new Column("collected", MONEY),
            new Column("refunded", MONEY),
            // Only Net may be negative, a number a spreadsheet reads as one; never -0.00.
            new Column("netCollections", "(?!-0\\.00\\z)-?" + MONEY));

    private record Column(String name, Pattern pattern) {
        Column(String name, String pattern) { this(name, Pattern.compile(pattern)); }
    }

    private ReportCsv() {}

    /** {@code generatedAt} is when the file is made; {@code summary.asOf()} is when its data was read. */
    static File render(ReportSummary summary, Instant generatedAt) {
        List<String> row = List.of(summary.period(), summary.from().toString(), summary.to().toString(),
                summary.timezone(), TIME.format(generatedAt), TIME.format(summary.asOf()),
                Long.toString(summary.ordersPlaced()), summary.originalOrderValue(), summary.collected(),
                summary.refunded(), summary.netCollections());
        for (int index = 0; index < row.size(); index++) {
            Column column = COLUMNS.get(index);
            if (!column.pattern().matcher(row.get(index)).matches()) {
                throw new IllegalStateException("The report cell " + column.name() + " is not in its allowed form.");
            }
        }
        String fileName = "medi-wish-report-" + summary.from().format(DateTimeFormatter.BASIC_ISO_DATE) + "-"
                + summary.to().format(DateTimeFormatter.BASIC_ISO_DATE) + ".csv";
        return new File(fileName, writeRecords(List.of(COLUMNS.stream().map(Column::name).toList(), row)));
    }

    /** The byte-order mark and the records with RFC 4180 quoting: a cell with a comma, quote, CR or LF is quoted. */
    static byte[] writeRecords(List<List<String>> records) {
        var out = new ByteArrayOutputStream();
        out.writeBytes(BOM);
        try (var writer = CsvWriter.builder().lineDelimiter(LineDelimiter.CRLF)
                .build(new OutputStreamWriter(out, StandardCharsets.UTF_8))) {
            for (List<String> record : records) writer.writeRecord(record);
        } catch (IOException impossible) {
            throw new UncheckedIOException(impossible);
        }
        return out.toByteArray();
    }
}
