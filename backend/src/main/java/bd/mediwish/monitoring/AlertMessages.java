package bd.mediwish.monitoring;

import bd.mediwish.environment.DeploymentEnvironment;
import bd.mediwish.notification.OutgoingEmail;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.context.MessageSource;
import org.springframework.stereotype.Component;

import java.util.Locale;

/**
 * Renders one alert notice as an English plain-text email from {@code messages.properties}: the subject
 * {@code monitoring.alert.subject} with the Ticket 54 deployment identity, the alert title ({@code monitoring.alert.<ALERT>.title})
 * and the state; the body {@code monitoring.alert.body} with exactly the alert, state, since (UTC), value and the
 * diagnostics path. A resolved email carries no measured value: {@code n/a}, or for the window-based
 * {@code NOTIFICATIONS_EXHAUSTED} "none in the last {window}". Nothing else enters the email.
 */
@Component
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
class AlertMessages {
    private final MessageSource messages;
    private final MonitoringProperties properties;
    private final DeploymentEnvironment environment;

    AlertMessages(MessageSource messages, MonitoringProperties properties, DeploymentEnvironment environment) {
        this.messages = messages;
        this.properties = properties;
        this.environment = environment;
    }

    OutgoingEmail email(AlertBook.Notice notice) {
        String title = message("monitoring.alert." + notice.alert() + ".title");
        String subject = message("monitoring.alert.subject", environment.value(), title, notice.state().name());
        String body = message("monitoring.alert.body", notice.alert().name(), notice.state().name(),
                notice.since().toString(), value(notice));
        return new OutgoingEmail(notice.recipient(), subject, body, notice.dedupeKey());
    }

    private String value(AlertBook.Notice notice) {
        if (notice.state() == AlertBook.State.FIRING) return notice.value();
        if (notice.alert() == OperationalAlert.NOTIFICATIONS_EXHAUSTED) {
            return message("monitoring.alert.resolved.window", properties.exhaustedWindow().toString());
        }
        return AlertRules.NO_VALUE;
    }

    private String message(String key, Object... arguments) {
        return messages.getMessage(key, arguments, Locale.ENGLISH);
    }
}
