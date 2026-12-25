package bd.mediwish.auth;

import bd.mediwish.user.User;
import bd.mediwish.user.UserProfile;
import bd.mediwish.user.UserService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import java.nio.charset.StandardCharsets;
import java.util.Optional;

/**
 * HTTP adapter for registration and password-backed session operations.
 * Refresh-token hashing, JWT verification and session transitions remain in
 * the application services behind this controller.
 */
@RestController
@RequestMapping("/api/auth")
class AuthController {
    private static final int MAX_IDENTIFIER_LENGTH = 320;
    // Wider than registration's 6–30 rule, so accounts with an older or legacy password can still sign in.
    private static final int MAX_SIGN_IN_PASSWORD_LENGTH = 128;

    private final UserService users;
    private final AuthenticationService authentication;
    private final RefreshCookieAdapter refreshCookies;
    private final PublicAuthLimiter limits;

    AuthController(UserService users, AuthenticationService authentication, RefreshCookieAdapter refreshCookies,
                   PublicAuthLimiter limits) {
        this.users = users;
        this.authentication = authentication;
        this.refreshCookies = refreshCookies;
        this.limits = limits;
    }

    record Registration(String username, String mobile, String email, String password) {}

    record Registered(String username, String mobile, String email) {}

    record LoginRequest(String identifier, String password) {}

    record SessionResponse(String accessToken, String tokenType, long expiresIn, UserProfile user) {
        static SessionResponse from(AuthenticationService.AuthenticatedSession session) {
            return new SessionResponse(session.accessToken(), "Bearer", session.expiresIn(), session.user());
        }
    }

    record CsrfBootstrapResponse(String csrfToken) {}

    @PostMapping("/register")
    @ResponseStatus(HttpStatus.CREATED)
    Registered register(@RequestBody Registration request, HttpServletRequest servletRequest) {
        // Every attempt that reaches here counts (Ticket 77), invalid fields and taken identifiers included.
        limits.registration(servletRequest.getRemoteAddr());
        User user = users.register(request.username(), request.mobile(), request.email(), request.password());
        return new Registered(user.username(), user.mobile(), user.email());
    }

    @PostMapping("/login")
    SessionResponse login(@RequestBody LoginRequest request, HttpServletRequest servletRequest,
                          HttpServletResponse response) {
        if (isBlankOrLongerThan(request.identifier(), MAX_IDENTIFIER_LENGTH)
                || isBlankOrLongerThan(request.password(), MAX_SIGN_IN_PASSWORD_LENGTH)
                // Half a surrogate pair is answered without Argon2, so it must not take a sign-in slot.
                || !StandardCharsets.UTF_8.newEncoder().canEncode(request.password())) {
            throw new InvalidRequestException();
        }
        return issue(authentication.signIn(request.identifier(), request.password(), servletRequest.getRemoteAddr()),
                response);
    }

    @GetMapping("/csrf")
    CsrfBootstrapResponse csrf(CsrfToken token) {
        // Reading the deferred token forces CookieCsrfTokenRepository to emit XSRF-TOKEN.
        // The body lets a separate frontend origin echo the nonce without reading an API-origin cookie.
        return new CsrfBootstrapResponse(token.getToken());
    }

    /** No refresh cookie means signed out (204); a rejected cookie is cleared with the 401. */
    @PostMapping("/refresh")
    ResponseEntity<SessionResponse> refresh(HttpServletRequest request, HttpServletResponse response) {
        try {
            Optional<String> presented = refreshCookies.read(request);
            if (presented.isEmpty()) return ResponseEntity.noContent().build();
            return ResponseEntity.ok(issue(authentication.refresh(presented.get()), response));
        } catch (AuthenticationRequiredException exception) {
            refreshCookies.clear(response);
            throw exception;
        }
    }

    @PostMapping("/logout")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void logout(HttpServletRequest request, HttpServletResponse response) {
        authentication.logout(refreshCookies.readAll(request));
        refreshCookies.clear(response);
    }

    private SessionResponse issue(AuthenticationService.AuthenticatedSession session, HttpServletResponse response) {
        refreshCookies.set(response, session.refreshToken(), session.refreshExpiresAt());
        return SessionResponse.from(session);
    }

    private static boolean isBlankOrLongerThan(String value, int maxLength) {
        return value == null || value.isBlank() || value.length() > maxLength;
    }
}
