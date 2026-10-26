package bd.mediwish.admin;

import bd.mediwish.address.SavedAddress;
import bd.mediwish.auth.InvalidRequestException;
import bd.mediwish.user.AccountState;
import bd.mediwish.user.IdentifierFormats;
import tools.jackson.databind.JsonNode;

import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

/** Pure validation and projection rules for Admin-only profile reads. */
public final class AdminProfileRules {
    public static final List<AccountState> VISIBLE_STATES = List.of(AccountState.ACTIVE, AccountState.CLOSURE_REQUESTED);
    private static final Pattern CONTROL = Pattern.compile("[\\p{Cc}\\p{Zl}\\p{Zp}]");

    private AdminProfileRules() {}

    public record SearchRequest(ProfileFilter filter, int page, int size) {}

    static SearchRequest searchRequest(JsonNode body) {
        if (body == null || !body.isObject()
                || !Set.of("username", "mobile", "email", "page", "size").containsAll(body.propertyNames())) {
            throw new InvalidRequestException();
        }
        ProfileFilter filter = null;
        for (var kind : AdminProfileAccess.FilterKind.values()) {
            String key = kind.name().toLowerCase(Locale.ROOT);
            if (!body.has(key)) continue;
            if (filter != null) throw new InvalidRequestException();
            JsonNode node = body.get(key);
            if (!node.isTextual()) throw new InvalidRequestException();
            String raw = node.asString();
            if (CONTROL.matcher(raw).find()) throw new InvalidRequestException();
            String value = raw.trim();
            switch (kind) {
                case USERNAME -> {
                    if (raw.length() > 50 || value.isEmpty()) throw new InvalidRequestException();
                    value = value.toLowerCase(Locale.ROOT);
                }
                case MOBILE -> {
                    if (!IdentifierFormats.isMobile(value)) throw new InvalidRequestException();
                }
                case EMAIL -> {
                    value = value.toLowerCase(Locale.ROOT);
                    if (value.isEmpty() || !value.contains("@") || value.length() > 254) throw new InvalidRequestException();
                }
            }
            filter = new ProfileFilter(kind, value);
        }
        long page = body.has("page") ? integer(body.get("page")) : 0;
        long size = body.has("size") ? integer(body.get("size")) : 20;
        if (page > Integer.MAX_VALUE || size < 1 || size > 50) throw new InvalidRequestException();
        return new SearchRequest(filter, (int) page, (int) size);
    }

    static boolean overflows(int page, int size) { return (long) page * size > Integer.MAX_VALUE; }

    static String usernamePattern(String value) {
        return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%";
    }

    static ProfileDetail detail(ProfileRow row, List<SavedAddress> addresses) {
        var projected = addresses.stream().map(address -> new ProfileAddress(address.id(), address.label(),
                address.recipientName(), address.mobile(), address.addressLine(), address.city(), address.isDefault())).toList();
        return new ProfileDetail(row.id(), row.username(), row.role(), row.createdAt(), row.fullName(), row.mobile(),
                row.mobileVerified(), row.pendingMobile(), row.email(), row.dateOfBirth(), row.accountState(),
                row.profileVersion(), projected);
    }

    private static long integer(JsonNode value) {
        if (value == null || !value.isIntegralNumber() || !value.canConvertToLong() || value.longValue() < 0) {
            throw new InvalidRequestException();
        }
        return value.longValue();
    }
}
