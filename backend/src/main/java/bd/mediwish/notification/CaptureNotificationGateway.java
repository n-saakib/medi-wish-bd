package bd.mediwish.notification;

import tools.jackson.databind.json.JsonMapper;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.StandardOpenOption;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

/**
 * The {@code capture} provider of local, test and hosted testing starts, for both channels (E12, D2): each send writes
 * one UTF-8 JSON file
 * {@code <CHANNEL>-<dedupeKey>-<uuid>.json} into the capture directory with exactly {@code channel}, {@code dedupeKey},
 * {@code recipient}, {@code subject} (email only) and {@code text} (SMS text or email body), and answers
 * {@code Accepted}. The file is written as {@code <name>.json.tmp} and atomically renamed, so readers listing
 * {@code *.json} never see a partial file; a resend writes a new file. Any failure before the rename answers
 * {@code Unavailable}. The constructor does no IO and the directory is never created here: the start check requires it.
 */
final class CaptureNotificationGateway implements SmsGateway, EmailTransport {
    private static final JsonMapper JSON = JsonMapper.builder().build();

    private final Path directory;

    CaptureNotificationGateway(Path directory) {
        this.directory = directory;
    }

    @Override
    public SendResult send(OutgoingSms sms) {
        var content = new LinkedHashMap<String, Object>();
        content.put("channel", NotificationChannel.SMS.name());
        content.put("dedupeKey", sms.dedupeKey());
        content.put("recipient", sms.to());
        content.put("text", sms.text());
        return write(NotificationChannel.SMS, sms.dedupeKey(), content);
    }

    @Override
    public SendResult send(OutgoingEmail email) {
        var content = new LinkedHashMap<String, Object>();
        content.put("channel", NotificationChannel.EMAIL.name());
        content.put("dedupeKey", email.dedupeKey());
        content.put("recipient", email.to());
        content.put("subject", email.subject());
        content.put("text", email.body());
        return write(NotificationChannel.EMAIL, email.dedupeKey(), content);
    }

    private SendResult write(NotificationChannel channel, String dedupeKey, Map<String, Object> content) {
        String name = channel.name() + "-" + dedupeKey + "-" + UUID.randomUUID() + ".json";
        Path temporary = directory.resolve(name + ".tmp");
        try {
            Files.write(temporary, JSON.writeValueAsBytes(content), StandardOpenOption.CREATE_NEW,
                    StandardOpenOption.WRITE);
            Files.move(temporary, directory.resolve(name), StandardCopyOption.ATOMIC_MOVE);
            return new SendResult.Accepted();
        } catch (IOException | RuntimeException failure) {
            try {
                Files.deleteIfExists(temporary);
            } catch (IOException | RuntimeException ignored) {
                // Nothing more to do: the send is already reported as not accepted.
            }
            return new SendResult.Unavailable();
        }
    }

    @Override
    public String toString() {
        return "CaptureNotificationGateway[]";
    }
}
