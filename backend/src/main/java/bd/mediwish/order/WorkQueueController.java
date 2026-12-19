package bd.mediwish.order;

import bd.mediwish.auth.InvalidRequestException;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/** Ticket 48: current work queues for Admin and Moderator (authorized in {@code SecurityConfiguration}). */
@RestController
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
class WorkQueueController {
    private final WorkQueueService queues;

    WorkQueueController(WorkQueueService queues) {
        this.queues = queues;
    }

    /**
     * The route takes no parameters: any query string, including a bare {@code ?} (an empty, not absent, string), is
     * refused after authorization and before the read.
     */
    @GetMapping("/api/staff/work-queues")
    WorkQueueViews.WorkQueues read(HttpServletRequest request) {
        if (request.getQueryString() != null) throw new InvalidRequestException();
        return queues.read();
    }
}
