package bd.mediwish.admin;

import bd.mediwish.auth.CurrentUserAuthentication.CurrentUser;
import bd.mediwish.auth.InvalidRequestException;
import org.springframework.http.MediaType;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import tools.jackson.databind.JsonNode;

import java.util.UUID;
import java.util.regex.Pattern;

/** Strict, read-only Admin routes; the security chain checks the current role and staff MFA first. */
@RestController
@RequestMapping("/api/admin/users")
class AdminProfileController {
    private static final Pattern UUID_TEXT = Pattern.compile("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}");
    private final AdminProfileService profiles;

    AdminProfileController(AdminProfileService profiles) { this.profiles = profiles; }

    @PostMapping(value = "/profile-search", consumes = MediaType.APPLICATION_JSON_VALUE)
    ProfilePage search(@AuthenticationPrincipal CurrentUser current, @RequestBody JsonNode body) {
        var request = AdminProfileRules.searchRequest(body);
        return profiles.search(current.userId(), request.filter(), request.page(), request.size());
    }

    @GetMapping("/{userId}/profile")
    ProfileDetail detail(@AuthenticationPrincipal CurrentUser current, @PathVariable String userId) {
        UUID id = userId(userId);
        return profiles.detail(current.userId(), id);
    }

    private static UUID userId(String value) {
        if (value == null || !UUID_TEXT.matcher(value).matches()) throw new InvalidRequestException();
        return UUID.fromString(value);
    }
}
