package bd.mediwish.catalog;

import bd.mediwish.auth.InvalidRequestException;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/** Ticket 49: the stored Most Sold ranking for Admin and Moderator (authorized in {@code SecurityConfiguration}). */
@RestController
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
class StaffMostSoldController {
    private final StaffMostSoldService mostSold;

    StaffMostSoldController(StaffMostSoldService mostSold) {
        this.mostSold = mostSold;
    }

    /**
     * The route takes no parameters: any query string, including a bare {@code ?} (an empty, not absent, string), is
     * refused after authorization and before the read.
     */
    @GetMapping("/api/staff/most-sold")
    MostSoldViews.Staff read(HttpServletRequest request) {
        if (request.getQueryString() != null) throw new InvalidRequestException();
        return mostSold.read();
    }
}
