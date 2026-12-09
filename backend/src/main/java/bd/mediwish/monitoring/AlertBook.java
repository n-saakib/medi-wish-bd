package bd.mediwish.monitoring;

import java.time.Instant;
import java.util.ArrayList;
import java.util.EnumMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * The in-memory dedupe state machine, per alert and recipient (pure, single-threaded: only the monitor pass uses it).
 * {@code OK -> FIRING} queues one firing notice per recipient; staying {@code FIRING} queues nothing;
 * {@code FIRING -> OK} drops the still-unsent firing notices and queues one resolved notice to each recipient whose
 * firing notice was accepted. A notice stays due, with its dedupe key, until {@link #accepted}; there are no reminders.
 * A restart forgets everything, so a condition still true fires once more.
 */
final class AlertBook {
    enum State { FIRING, RESOLVED }

    /** One email due to one recipient; {@code dedupeKey} is generated once and reused on every retry. */
    record Notice(OperationalAlert alert, State state, String recipient, Instant since, String value,
                  String dedupeKey) {}

    /** One firing episode: the firing notices still unsent, by recipient, and the recipients that accepted one. */
    private record Episode(Map<String, Notice> unsent, Set<String> notified) {}

    private final List<String> recipients;
    private final Map<OperationalAlert, Episode> active = new EnumMap<>(OperationalAlert.class);
    private final Map<String, Notice> unsentResolved = new LinkedHashMap<>();

    AlertBook(List<String> recipients) {
        this.recipients = List.copyOf(recipients);
    }

    /**
     * Applies the alerts firing at {@code now} (with their values) and returns every notice now due: the unsent
     * resolved notices first, then the unsent firing notices.
     */
    List<Notice> apply(Map<OperationalAlert, String> firing, Instant now) {
        for (var alert : List.copyOf(active.keySet())) {
            if (firing.containsKey(alert)) continue;
            for (String recipient : active.remove(alert).notified()) {
                var resolved = notice(alert, State.RESOLVED, recipient, now, AlertRules.NO_VALUE);
                unsentResolved.put(resolved.dedupeKey(), resolved);
            }
        }
        firing.forEach((alert, value) -> active.computeIfAbsent(alert, opened -> {
            var unsent = new LinkedHashMap<String, Notice>();
            for (String recipient : recipients) unsent.put(recipient, notice(alert, State.FIRING, recipient, now, value));
            return new Episode(unsent, new HashSet<>());
        }));
        // Earlier episodes' resolved notices go first, so a re-fired alert's FIRING email is the latest one sent.
        var due = new ArrayList<Notice>(unsentResolved.values());
        active.values().forEach(episode -> due.addAll(episode.unsent().values()));
        return due;
    }

    /** Marks {@code notice} sent; a notice of an episode that has since ended changes nothing. */
    void accepted(Notice notice) {
        if (notice.state() == State.RESOLVED) {
            unsentResolved.remove(notice.dedupeKey());
            return;
        }
        var episode = active.get(notice.alert());
        if (episode != null && episode.unsent().remove(notice.recipient(), notice)) {
            episode.notified().add(notice.recipient());
        }
    }

    /** The alerts currently firing. */
    Set<OperationalAlert> active() {
        return Set.copyOf(active.keySet());
    }

    private static Notice notice(OperationalAlert alert, State state, String recipient, Instant since, String value) {
        return new Notice(alert, state, recipient, since, value, UUID.randomUUID().toString());
    }
}
