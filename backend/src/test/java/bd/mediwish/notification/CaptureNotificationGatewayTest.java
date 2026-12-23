package bd.mediwish.notification;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import tools.jackson.databind.json.JsonMapper;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

/** Ticket 26 U-N13: the capture provider writes one complete JSON file per send. */
class CaptureNotificationGatewayTest {
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final String KEY = "0123456789ABCDEFGHJK";
    private static final String UUID_SHAPE = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

    @TempDir
    Path directory;

    // U-N13
    @Test
    void everySendWritesOneCompleteFileOfItsChannel() throws IOException {
        var gateway = new CaptureNotificationGateway(directory);
        var sms = new OutgoingSms("01700000000", "Medi Wish: synthetic text", KEY);
        var email = new OutgoingEmail("buyer@example.test", "Your order", "Line one\nLine two", KEY);

        // Each is sent twice: a resend writes another file.
        assertThat(gateway.send(sms)).isInstanceOf(SendResult.Accepted.class);
        assertThat(gateway.send(sms)).isInstanceOf(SendResult.Accepted.class);
        assertThat(gateway.send(email)).isInstanceOf(SendResult.Accepted.class);
        assertThat(gateway.send(email)).isInstanceOf(SendResult.Accepted.class);

        assertThat(files()).hasSize(4);
        var smsContent = Map.<String, Object>of("channel", "SMS", "dedupeKey", KEY, "recipient", "01700000000",
                "text", "Medi Wish: synthetic text");
        var emailContent = Map.<String, Object>of("channel", "EMAIL", "dedupeKey", KEY, "recipient",
                "buyer@example.test", "subject", "Your order", "text", "Line one\nLine two");
        for (var expected : List.of(smsContent, emailContent)) {
            String channel = (String) expected.get("channel");
            String name = channel + "-" + KEY + "-" + UUID_SHAPE + "\\.json";
            var written = files().stream().filter(file -> file.getFileName().toString().matches(name)).toList();
            assertThat(written).as(channel).hasSize(2);
            for (Path file : written) {
                assertThat(read(file)).as(channel).isEqualTo(expected);
            }
        }
    }

    @Test
    void anUnwritableDirectoryAnswersUnavailableAndLeavesNoFile() throws IOException {
        Path regularFile = Files.createFile(directory.resolve("not-a-directory"));
        var gateway = new CaptureNotificationGateway(regularFile);

        assertThat(gateway.send(new OutgoingSms("01700000000", "text", KEY))).isInstanceOf(SendResult.Unavailable.class);
        assertThat(gateway.send(new OutgoingEmail("a@example.test", "s", "b", KEY)))
                .isInstanceOf(SendResult.Unavailable.class);
        try (Stream<Path> all = Files.list(directory)) {
            assertThat(all).containsExactly(regularFile);
        }
    }

    @Test
    void textFormsLeaveOutEveryPersonalValue() {
        assertThat(new CaptureNotificationGateway(directory).toString()).isEqualTo("CaptureNotificationGateway[]");
        assertThat(new OutgoingSms("01700000000", "secret text", KEY).toString())
                .doesNotContain("01700000000", "secret text").contains(KEY);
        assertThat(new OutgoingEmail("a@example.test", "subject", "body", KEY).toString())
                .doesNotContain("a@example.test", "subject", "body").contains(KEY);
    }

    private List<Path> files() throws IOException {
        try (Stream<Path> all = Files.list(directory)) {
            List<Path> files = all.sorted().toList();
            assertThat(files).as("no temporary file is left").noneMatch(f -> f.toString().endsWith(".tmp"));
            return files;
        }
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> read(Path file) throws IOException {
        return JSON.readValue(Files.readString(file), Map.class);
    }
}
