package bd.mediwish.storage;

import java.util.regex.Pattern;

/** The one key shape every adapter accepts: a canonical Product and image UUID. */
final class ObjectKeys {
    private static final String UUID_PATTERN = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
    private static final Pattern KEY = Pattern.compile("products/" + UUID_PATTERN + "/" + UUID_PATTERN + "\\.(jpg|png)");

    static void check(String key) {
        if (key == null || !KEY.matcher(key).matches()) throw new IllegalArgumentException("Invalid object key");
    }

    private ObjectKeys() {}
}
