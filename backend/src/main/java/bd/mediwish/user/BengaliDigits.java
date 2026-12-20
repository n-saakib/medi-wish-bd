package bd.mediwish.user;

/**
 * Ticket 65: typed numeric fields accept Bengali digits (U+09E6 to U+09EF) typed on a Bangla keyboard. This maps exactly
 * those ten characters onto {@code 0} to {@code 9}, one for one, and changes nothing else (letters, spaces, joiners,
 * other scripts' digits), so the length and order are kept and each caller's existing validation still decides.
 * It is applied only before the validation of mobile numbers, Tracking Numbers, money amounts and the percent value;
 * never to passwords, recovery codes, usernames, emails, names, notes or search text.
 */
public final class BengaliDigits {
    private static final char FIRST = '\u09E6';
    private static final char LAST = '\u09EF';

    private BengaliDigits() {}

    /** {@code text} with each Bengali digit replaced by its Latin digit; {@code null} stays {@code null}. */
    public static String toLatin(String text) {
        if (text == null) return null;
        StringBuilder mapped = null;
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            if (c >= FIRST && c <= LAST) {
                if (mapped == null) mapped = new StringBuilder(text);
                mapped.setCharAt(i, (char) ('0' + (c - FIRST)));
            }
        }
        return mapped == null ? text : mapped.toString();
    }
}
