package bd.mediwish.monitoring;

import bd.mediwish.environment.DeploymentEnvironment;
import org.junit.jupiter.api.Test;
import org.springframework.context.support.ResourceBundleMessageSource;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.ResourceBundle;

import static bd.mediwish.monitoring.OperationalAlert.DATABASE_UNAVAILABLE;
import static bd.mediwish.monitoring.OperationalAlert.NOTIFICATIONS_EXHAUSTED;
import static bd.mediwish.monitoring.OperationalAlert.NOTIFICATIONS_OVERDUE;
import static org.assertj.core.api.Assertions.assertThat;
import java.util.Locale;
import java.util.stream.Collectors;

/**
 * Ticket 53 U-53-03: the 4.4 alert email. Subject {@code Medi Wish {environment}: {title} {state}}, where the
 * environment is the Ticket 54 deployment identity ({@code production} or {@code testing}); body lines
 * {@code Alert}, {@code State}, {@code Since}, {@code Value}, {@code Details}; titles come from
 * {@code monitoring.alert.<ALERT>.title}, so only the key, not its wording, is pinned here.
 */
class AlertMessagesTest {
    private static final ResourceBundle BUNDLE = ResourceBundle.getBundle("messages", Locale.ROOT);
    private static final Instant SINCE = Instant.parse("2026-12-09T08:15:00Z");
    private static final String RECIPIENT = "ops-a@example.test";
    private static final MonitoringProperties PROPERTIES = new MonitoringProperties(true, Duration.ofMinutes(1),
            List.of(RECIPIENT), Duration.ofMinutes(5), Duration.ofMinutes(15), Duration.ofHours(1), 10);
    private final AlertMessages messages = new AlertMessages(source(), PROPERTIES, DeploymentEnvironment.PRODUCTION);

    @Test
    void aFiringEmailHasThePinnedSubjectAndBody() {
        var email = messages.email(notice(NOTIFICATIONS_OVERDUE, AlertBook.State.FIRING, "PT16M"));

        assertThat(email.to()).isEqualTo(RECIPIENT);
        assertThat(email.dedupeKey()).isEqualTo("key-1");
        assertThat(email.subject()).isEqualTo("Medi Wish production: " + title(NOTIFICATIONS_OVERDUE) + " FIRING");
        assertThat(email.body().lines()).containsExactly("Alert: NOTIFICATIONS_OVERDUE", "State: FIRING",
                "Since: 2026-12-09T08:15:00Z", "Value: PT16M", "Details: GET /actuator/health (Admin or Moderator).");
    }

    /** Ticket 54 E5: the subject label is the deployment identity, so a testing process never says production. */
    @Test
    void theSubjectNamesTheDeploymentIdentity() {
        var testing = new AlertMessages(source(), PROPERTIES, DeploymentEnvironment.TESTING)
                .email(notice(NOTIFICATIONS_OVERDUE, AlertBook.State.FIRING, "PT16M"));

        assertThat(testing.subject()).isEqualTo("Medi Wish testing: " + title(NOTIFICATIONS_OVERDUE) + " FIRING");
    }

    @Test
    void everyAlertHasATitleAndItsValue() {
        for (var alert : OperationalAlert.values()) {
            assertThat(title(alert)).as("title of %s", alert).isNotBlank();
            String value = alert == DATABASE_UNAVAILABLE ? "n/a" : "3";
            var email = messages.email(notice(alert, AlertBook.State.FIRING, value));
            assertThat(email.subject()).isEqualTo("Medi Wish production: " + title(alert) + " FIRING");
            assertThat(email.body().lines()).contains("Alert: " + alert, "Value: " + value);
        }
    }

    @Test
    void aResolvedEmailCarriesNoMeasuredValue() {
        for (var alert : List.of(DATABASE_UNAVAILABLE, NOTIFICATIONS_OVERDUE)) {
            var email = messages.email(notice(alert, AlertBook.State.RESOLVED, "PT16M"));
            assertThat(email.subject()).isEqualTo("Medi Wish production: " + title(alert) + " RESOLVED");
            assertThat(email.body().lines()).containsExactly("Alert: " + alert, "State: RESOLVED",
                    "Since: 2026-12-09T08:15:00Z", "Value: n/a", "Details: GET /actuator/health (Admin or Moderator).");
        }
    }

    @Test
    void aWindowBasedAlertResolvesWithNoneInTheLastWindow() {
        var email = messages.email(notice(NOTIFICATIONS_EXHAUSTED, AlertBook.State.RESOLVED, "2"));

        assertThat(email.body().lines()).containsExactly("Alert: NOTIFICATIONS_EXHAUSTED", "State: RESOLVED",
                "Since: 2026-12-09T08:15:00Z", "Value: none in the last PT1H",
                "Details: GET /actuator/health (Admin or Moderator).");
    }

    @Test
    void theEmailHoldsOnlyTheAllowedFields() {
        var email = messages.email(notice(NOTIFICATIONS_OVERDUE, AlertBook.State.FIRING, "PT16M"));

        assertThat(email.body().lines()).hasSize(5).allMatch(line ->
                line.matches("(Alert|State|Since|Value|Details): .+"));
    }

    private static AlertBook.Notice notice(OperationalAlert alert, AlertBook.State state, String value) {
        return new AlertBook.Notice(alert, state, RECIPIENT, SINCE, value, "key-1");
    }

    private static String title(OperationalAlert alert) {
        return BUNDLE.getString("monitoring.alert." + alert + ".title");
    }

    private static ResourceBundleMessageSource source() {
        var source = new ResourceBundleMessageSource();
        source.setBasename("messages");
        source.setDefaultEncoding("UTF-8");
        return source;
    }

    // ---- Ticket 65 U-B5: the alert email stays English, whatever the server's default language ----

    @Test
    void theAlertEmailIsTheSameEnglishUnderABengaliDefaultLanguage() {
        Locale saved = Locale.getDefault();
        try {
            for (boolean fallback : new boolean[] {false, true}) {
                Locale.setDefault(Locale.US);
                var underEnglish = renderEveryAlert(fallback);
                Locale.setDefault(Locale.forLanguageTag("bn-BD"));
                var underBangla = renderEveryAlert(fallback);

                assertThat(underBangla).as("fallback to system locale " + fallback).isEqualTo(underEnglish);
                assertThat(underBangla).isNotBlank().doesNotContainPattern("[\\u0980-\\u09FF]");
                // The root English bundle is the source of every title.
                for (var alert : OperationalAlert.values()) {
                    assertThat(underBangla).contains(ResourceBundle.getBundle("messages", Locale.ROOT)
                            .getString("monitoring.alert." + alert + ".title"));
                }
            }
        } finally {
            Locale.setDefault(saved);
        }
    }

    private static String renderEveryAlert(boolean fallbackToSystemLocale) {
        var source = new ResourceBundleMessageSource();
        source.setBasename("messages");
        source.setDefaultEncoding("UTF-8");
        source.setFallbackToSystemLocale(fallbackToSystemLocale);
        var rendering = new AlertMessages(source, PROPERTIES, DeploymentEnvironment.PRODUCTION);
        return java.util.Arrays.stream(OperationalAlert.values())
                .flatMap(alert -> java.util.Arrays.stream(AlertBook.State.values()).map(state -> {
                    var email = rendering.email(notice(alert, state, alert == DATABASE_UNAVAILABLE ? "n/a" : "3"));
                    return email.subject() + "\n" + email.body();
                }))
                .collect(Collectors.joining("\n----\n"));
    }
}
