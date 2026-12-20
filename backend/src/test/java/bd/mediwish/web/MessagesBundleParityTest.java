package bd.mediwish.web;

import org.junit.jupiter.api.Test;
import org.springframework.context.support.ResourceBundleMessageSource;

import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.text.MessageFormat;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Properties;
import java.util.TreeSet;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Ticket 65 U-B3 and U-B4. U-B3: the server's own default language never decides which bundle an API message comes
 * from. U-B4: {@code messages_bn.properties} holds exactly the 33 {@code error.*} keys of {@code messages.properties},
 * each non-blank Bengali text of the same MessageFormat arity, and none of the notification, guest-password-email or
 * monitoring text, which stays English. The checker is itself tested with mutated copies, reporting the key.
 */
class MessagesBundleParityTest {
    private static final String[] ENGLISH_ONLY_PREFIXES = {"notification.", "guestPasswordEmail.", "monitoring."};
    private static final int ERROR_KEYS = 33;

    private static Properties load(String resource) throws IOException {
        var properties = new Properties();
        try (var in = MessagesBundleParityTest.class.getResourceAsStream(resource)) {
            assertThat(in).as(resource + " is on the classpath").isNotNull();
            properties.load(new InputStreamReader(in, StandardCharsets.UTF_8));
        }
        return properties;
    }

    private static Properties english() throws IOException {
        return load("/messages.properties");
    }

    private static Properties bengali() throws IOException {
        return load("/messages_bn.properties");
    }

    private static TreeSet<String> errorKeys(Properties properties) {
        var keys = new TreeSet<String>();
        properties.stringPropertyNames().stream().filter(key -> key.startsWith("error.")).forEach(keys::add);
        return keys;
    }

    private static int arguments(String pattern) {
        return new MessageFormat(pattern).getFormatsByArgumentIndex().length;
    }

    private static boolean hasBengaliScript(String text) {
        return text.codePoints().anyMatch(c -> Character.UnicodeScript.of(c) == Character.UnicodeScript.BENGALI);
    }

    /** Every parity problem of {@code bn} against {@code en}, each starting with the key it is about. */
    private static List<String> problems(Properties en, Properties bn) {
        var found = new ArrayList<String>();
        var expected = errorKeys(en);
        for (String key : expected) {
            if (!bn.containsKey(key)) found.add(key + ": missing from the Bengali bundle");
        }
        for (String key : new TreeSet<>(bn.stringPropertyNames())) {
            for (String prefix : ENGLISH_ONLY_PREFIXES) {
                if (key.startsWith(prefix)) found.add(key + ": this text stays English");
            }
            if (!expected.contains(key)) found.add(key + ": not an English error key");
        }
        for (String key : expected) {
            String text = bn.getProperty(key);
            if (text == null) continue;
            if (text.isBlank()) {
                found.add(key + ": blank");
                continue;
            }
            if (!hasBengaliScript(text)) found.add(key + ": no Bengali script");
            try {
                if (arguments(text) != arguments(en.getProperty(key))) found.add(key + ": argument count differs");
            } catch (IllegalArgumentException malformed) {
                found.add(key + ": not a valid MessageFormat pattern");
            }
            // Without arguments Spring returns the text as written, so a doubled quote would show up doubled.
            if (arguments(en.getProperty(key)) == 0 && text.contains("''")) found.add(key + ": doubled apostrophe");
            if (text.length() > 200) found.add(key + ": longer than 200 characters");
            if (!text.equals(text.strip())) found.add(key + ": leading or trailing space");
        }
        return found;
    }

    // U-B4
    @Test
    void theBengaliBundleHoldsExactlyTheThirtyThreeErrorKeysOfTheEnglishBundle() throws IOException {
        var en = english();
        var bn = bengali();

        assertThat(errorKeys(en)).hasSize(ERROR_KEYS);
        assertThat(errorKeys(bn)).isEqualTo(errorKeys(en));
        assertThat(new TreeSet<>(bn.stringPropertyNames())).isEqualTo(errorKeys(en));
    }

    @Test
    void everyBengaliMessageIsNonBlankBengaliScriptWithTheSameArgumentsAsTheEnglishOne() throws IOException {
        assertThat(problems(english(), bengali())).isEmpty();
    }

    @Test
    void noNotificationGuestPasswordEmailOrMonitoringKeyIsTranslated() throws IOException {
        for (String key : bengali().stringPropertyNames()) {
            for (String prefix : ENGLISH_ONLY_PREFIXES) assertThat(key).as(key).doesNotStartWith(prefix);
        }
        // They still exist in English, so they were not removed from the base bundle by accident.
        var en = english();
        for (String prefix : ENGLISH_ONLY_PREFIXES) {
            assertThat(en.stringPropertyNames()).as(prefix).anyMatch(key -> key.startsWith(prefix));
        }
    }

    @Test
    void theEnglishBundleItselfHasNoBengaliText() throws IOException {
        for (String key : english().stringPropertyNames()) {
            assertThat(hasBengaliScript(english().getProperty(key))).as(key).isFalse();
        }
    }

    // U-B4: the checker reports the key of every kind of drift.
    @Test
    void theParityCheckNamesTheKeyOfAMissingExtraBlankOrMismatchedMessage() throws IOException {
        var en = english();

        var missing = bengali();
        missing.remove("error.CART_FULL");
        assertThat(problems(en, missing)).anyMatch(p -> p.startsWith("error.CART_FULL:") && p.contains("missing"));

        var extra = bengali();
        extra.setProperty("error.NOT_A_CODE", "\u09AD\u09C1\u09B2");
        assertThat(problems(en, extra)).anyMatch(p -> p.startsWith("error.NOT_A_CODE:"));

        var blank = bengali();
        blank.setProperty("error.NOT_FOUND", "  ");
        assertThat(problems(en, blank)).anyMatch(p -> p.startsWith("error.NOT_FOUND:") && p.contains("blank"));

        var latin = bengali();
        latin.setProperty("error.NOT_FOUND", "Not found.");
        assertThat(problems(en, latin)).anyMatch(p -> p.startsWith("error.NOT_FOUND:") && p.contains("Bengali script"));

        var arity = bengali();
        arity.setProperty("error.ACCESS_DENIED", "\u09AA\u09CD\u09B0\u09AC\u09C7\u09B6 {0}");
        assertThat(problems(en, arity)).anyMatch(p -> p.startsWith("error.ACCESS_DENIED:") && p.contains("argument"));

        var broken = bengali();
        broken.setProperty("error.ACCESS_DENIED", "\u09AA\u09CD\u09B0\u09AC\u09C7\u09B6 {0");
        assertThat(problems(en, broken)).anyMatch(p -> p.startsWith("error.ACCESS_DENIED:"));

        var doubled = bengali();
        doubled.setProperty("error.ACCESS_DENIED", "\u09AA\u09CD\u09B0\u09AC\u09C7\u09B6 ''\u09A8\u09C7\u0987''");
        assertThat(problems(en, doubled)).anyMatch(p -> p.startsWith("error.ACCESS_DENIED:") && p.contains("apostrophe"));

        var translated = bengali();
        translated.setProperty("notification.ORDER_PLACED.sms", "\u09AD\u09C1\u09B2");
        translated.setProperty("guestPasswordEmail.subject", "\u09AD\u09C1\u09B2");
        translated.setProperty("monitoring.alert.subject", "\u09AD\u09C1\u09B2");
        assertThat(problems(en, translated)).anyMatch(p -> p.startsWith("notification.ORDER_PLACED.sms:"))
                .anyMatch(p -> p.startsWith("guestPasswordEmail.subject:"))
                .anyMatch(p -> p.startsWith("monitoring.alert.subject:"));
    }

    // U-B3
    @Test
    void theServersDefaultLanguageNeverChoosesTheBundle() throws IOException {
        var en = english();
        var bn = bengali();
        Locale saved = Locale.getDefault();
        try {
            for (Locale system : new Locale[] {Locale.forLanguageTag("bn-BD"), Locale.US, Locale.FRANCE,
                    Locale.JAPAN, Locale.ROOT}) {
                Locale.setDefault(system);
                var source = new ResourceBundleMessageSource();
                source.setBasename("messages");
                source.setDefaultEncoding("UTF-8");
                source.setFallbackToSystemLocale(false);
                for (String key : errorKeys(en)) {
                    assertThat(source.getMessage(key, null, Locale.ENGLISH)).as(system + " " + key)
                            .isEqualTo(en.getProperty(key));
                    assertThat(source.getMessage(key, null, Locale.ROOT)).as(system + " root " + key)
                            .isEqualTo(en.getProperty(key));
                    assertThat(source.getMessage(key, null, Locale.US)).as(system + " us " + key)
                            .isEqualTo(en.getProperty(key));
                    assertThat(source.getMessage(key, null, Locale.forLanguageTag("bn"))).as(system + " bn " + key)
                            .isEqualTo(bn.getProperty(key));
                    // A language with no bundle falls to the English base, not to the server's language.
                    assertThat(source.getMessage(key, null, Locale.FRENCH)).as(system + " fr " + key)
                            .isEqualTo(en.getProperty(key));
                }
            }
        } finally {
            Locale.setDefault(saved);
        }
    }
}
