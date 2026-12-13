package bd.mediwish.order;

import bd.mediwish.auth.AuthenticationRequiredException;
import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseCookie;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.ObjectMapper;

import java.util.Arrays;
import java.util.List;

/**
 * Ticket 30 guest Order tracking routes (contract 4.1): the lookup sets the {@code MW_GUEST_ORDER} access cookie, the
 * current-Order read uses only that cookie, and ending access clears it. No route takes an Order id or reads a Bearer
 * token. Ticket 38 adds the cancellation of the current Order (body exactly {@code {}}, parsed before the cookie is
 * checked, as the lookup's); Ticket 35 adds the refund request on the current Order.
 */
@RestController
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
class GuestOrderController {
    private final GuestOrderService guestOrders;
    private final GuestOrderAccess access;
    private final RefundService refunds;
    private final ObjectMapper json;

    /** {@code json} is the application's mapper, as in {@code CheckoutController}. */
    GuestOrderController(GuestOrderService guestOrders, GuestOrderAccess access, RefundService refunds,
                         ObjectMapper json) {
        this.guestOrders = guestOrders;
        this.access = access;
        this.refunds = refunds;
        this.json = json;
    }

    /** {@code 204} with the access cookie; a non-JSON body is refused ({@code 415}) before it is read. */
    @PostMapping(value = "/api/guest-orders/lookup", consumes = MediaType.APPLICATION_JSON_VALUE)
    ResponseEntity<Void> lookup(HttpServletRequest request, @RequestBody(required = false) byte[] body) {
        var lookup = GuestOrderRequests.parse(body, json);
        return withCookie(access.cookie(guestOrders.lookup(lookup, request.getRemoteAddr())));
    }

    @GetMapping("/api/guest-orders/current")
    OrderHistoryViews.TrackedOrder current(HttpServletRequest request) {
        return guestOrders.current(token(request));
    }

    @PostMapping(value = "/api/guest-orders/current/cancel", consumes = MediaType.APPLICATION_JSON_VALUE)
    OrderHistoryViews.TrackedOrder cancel(HttpServletRequest request, @RequestBody(required = false) byte[] body) {
        GuestOrderRequests.cancel(body, json);
        return guestOrders.cancel(token(request));
    }

    /**
     * Ticket 35 (A1, A4): a refund request on the granted guest Order, answered with the tracked Order. The cookie and
     * its grant ({@code 401}) are checked before the body ({@code 400}); CSRF is checked earlier by the framework.
     */
    @PostMapping(value = "/api/guest-orders/current/refund-request", consumes = MediaType.APPLICATION_JSON_VALUE)
    OrderHistoryViews.TrackedOrder requestRefund(HttpServletRequest request,
                                                 @RequestBody(required = false) byte[] body) {
        var grant = access.verify(token(request)).orElseThrow(AuthenticationRequiredException::new);
        return refunds.submitGuest(grant, OrderHistoryRequests.refundReason(GuestOrderRequests.read(body, json)));
    }

    @DeleteMapping("/api/guest-orders/current")
    ResponseEntity<Void> end() {
        return withCookie(access.cleared());
    }

    /** Exactly one {@code MW_GUEST_ORDER} value; none or several mean no access (unlike {@code @CookieValue}). */
    private static String token(HttpServletRequest request) {
        Cookie[] cookies = request.getCookies();
        List<String> values = cookies == null ? List.of() : Arrays.stream(cookies)
                .filter(cookie -> GuestOrderAccess.COOKIE.equals(cookie.getName())).map(Cookie::getValue).toList();
        if (values.size() != 1) throw new AuthenticationRequiredException();
        return values.getFirst();
    }

    private static ResponseEntity<Void> withCookie(ResponseCookie cookie) {
        return ResponseEntity.noContent().header(HttpHeaders.SET_COOKIE, cookie.toString()).build();
    }
}
